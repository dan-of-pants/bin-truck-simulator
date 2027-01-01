import * as THREE from 'three';
import type { BuildingDoorway, InteriorKind, SpeechBubbleSource } from '../types';
import { mergeStaticChildren } from '../utils/optimize';

export const INTERIOR_FLOOR_Y = -180;
export const ROOM_HALF_W = 7.0;
export const ROOM_HALF_D = 6.0;
export const ROOM_HEIGHT = 4.4;

const FADE_DURATION = 0.22;
const EXIT_DOOR_Z = 3.8;
const EXIT_DOOR_HALF_X = 2.2;
const STATION_INTERACT_RANGE = 2.4;
const PUNCH_HIT_RANGE = 2.6;
const MENACE_COOL_RATE = 9.0;

export interface InteriorBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floorY: number;
  ceilingY: number;
}

export interface InteriorActionContext {
  bankCash: number;
  playerHp: number;
  playerMaxHp: number;
  spendCash: (amount: number) => boolean;
  healPlayer: (amount: number) => number;
  refillStamina: (amount: number) => void;
  adjustMenace: (delta: number) => void;
  clearPoliceAndMenace: () => void;
  showToast: (text: string, variant?: 'cash' | 'menace' | 'info') => void;
  spawnPopup: (text: string, pos: THREE.Vector3, color?: 'gold' | 'red' | 'cyan' | 'green') => void;
  playSound: (sfx: 'cash' | 'heal' | 'bell' | 'crash' | 'punch' | 'gibberish' | 'arcade' | 'jukebox') => void;
}

type InteriorPhase = 'outside' | 'fading_in_enter' | 'inside' | 'fading_in_exit';

interface InteractiveStation {
  id: string;
  localPos: THREE.Vector3;
  prompt: string;
  cooldown: number;
  cooldownTimer: number;
  onInteract: (ctx: InteriorActionContext) => void;
}

interface InteriorProp {
  id: string;
  label: string;
  kind: 'standard' | 'punching_bag';
  group: THREE.Group;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
  restOffsetY: number;
  radius: number;
  settled: boolean;
  /** For pendulum punching bag */
  swingX: number;
  swingZ: number;
  swingVelX: number;
  swingVelZ: number;
  bagHitCooldown: number;
}

interface InteriorNpcRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  koHaloGroup: THREE.Group;
  hurtMaterials: THREE.MeshStandardMaterial[];
}

interface InteriorNpc {
  id: string;
  name: string;
  rig: InteriorNpcRig;
  localPos: THREE.Vector3;
  vel: THREE.Vector3;
  baseYaw: number;
  yaw: number;
  hp: number;
  maxHp: number;
  state: 'idle' | 'panicking' | 'ko';
  panicTimer: number;
  koTimer: number;
  hitFlashTimer: number;
  waveTimer: number;
  animTime: number;
  greetQuotes: string[];
  panicQuotes: string[];
  koQuotes: string[];
  propAngryQuotes: string[];
  bubble: SpeechBubbleSource | null;
}

interface AnimatedGlowTarget {
  kind: 'fire' | 'tv' | 'arcade' | 'jukebox' | 'bell';
  light?: THREE.PointLight;
  mesh?: THREE.Object3D;
  mat?: THREE.MeshStandardMaterial;
  baseIntensity: number;
  baseY: number;
  pulseBoost: number;
}

interface RoomResourceTracker {
  materials: THREE.Material[];
  textures: THREE.Texture[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(arr: readonly T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

function createSignTexture(
  width: number,
  height: number,
  painter: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  tracker: RoomResourceTracker
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  try {
    painter(ctx, width, height);
  } catch {
    return null;
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  tracker.textures.push(tex);
  return tex;
}

function createFlatMat(
  tracker: RoomResourceTracker,
  color: number,
  roughness = 0.82,
  metalness = 0.05,
  emissive = 0x000000,
  emissiveIntensity = 0
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    emissive,
    emissiveIntensity,
    flatShading: true,
  });
  tracker.materials.push(mat);
  return mat;
}

function createSignMat(
  tracker: RoomResourceTracker,
  tex: THREE.CanvasTexture | null,
  fallbackColor: number,
  emissiveHex = 0x000000,
  emissiveIntensity = 0
): THREE.MeshStandardMaterial {
  const params: THREE.MeshStandardMaterialParameters = {
    color: tex ? 0xffffff : fallbackColor,
    roughness: 0.55,
    metalness: 0.05,
    emissive: emissiveHex,
    emissiveIntensity,
  };
  if (tex) {
    params.map = tex;
    if (emissiveIntensity > 0) {
      params.emissiveMap = tex;
    }
  }
  const mat = new THREE.MeshStandardMaterial(params);
  tracker.materials.push(mat);
  return mat;
}

interface NpcStyleOptions {
  shirtColor: number;
  pantsColor: number;
  skinColor: number;
  hairColor: number;
  apronColor?: number;
  hatStyle?: 'none' | 'cap' | 'beanie' | 'police_cap' | 'headband' | 'bowtie';
  hatColor?: number;
}

function buildNpcRig(style: NpcStyleOptions, tracker: RoomResourceTracker): InteriorNpcRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const hurtMaterials: THREE.MeshStandardMaterial[] = [];
  const makeTracked = (c: number, r = 0.8, m = 0.05): THREE.MeshStandardMaterial => {
    const mat = createFlatMat(tracker, c, r, m);
    hurtMaterials.push(mat);
    return mat;
  };

  const skinMat = makeTracked(style.skinColor, 0.78);
  const shirtMat = makeTracked(style.shirtColor, 0.82);
  const pantsMat = makeTracked(style.pantsColor, 0.86);
  const shoeMat = makeTracked(0x26292e, 0.85);
  const hairMat = makeTracked(style.hairColor, 0.88);
  const eyeMat = createFlatMat(tracker, 0x15171a, 0.4);

  // Legs
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(-0.13, 0.72, 0);
  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(0.13, 0.72, 0);

  const legGeo = new THREE.BoxGeometry(0.18, 0.62, 0.18);
  const shoeGeo = new THREE.BoxGeometry(0.2, 0.14, 0.28);

  const leftLeg = new THREE.Mesh(legGeo, pantsMat);
  leftLeg.position.y = -0.31;
  const leftShoe = new THREE.Mesh(shoeGeo, shoeMat);
  leftShoe.position.set(0, -0.65, 0.04);
  leftLegPivot.add(leftLeg, leftShoe);

  const rightLeg = new THREE.Mesh(legGeo, pantsMat);
  rightLeg.position.y = -0.31;
  const rightShoe = new THREE.Mesh(shoeGeo, shoeMat);
  rightShoe.position.set(0, -0.65, 0.04);
  rightLegPivot.add(rightLeg, rightShoe);

  bodyPivot.add(leftLegPivot, rightLegPivot);

  // Torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.62, 0.28), shirtMat);
  torso.position.y = 1.03;
  bodyPivot.add(torso);

  if (style.apronColor !== undefined) {
    const apronMat = makeTracked(style.apronColor, 0.82);
    const apron = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.06), apronMat);
    apron.position.set(0, 0.92, 0.14);
    bodyPivot.add(apron);
  }

  if (style.hatStyle === 'bowtie') {
    const tieMat = createFlatMat(tracker, style.hatColor ?? 0xb91c1c, 0.5);
    const bow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.07, 0.05), tieMat);
    bow.position.set(0, 1.3, 0.15);
    bodyPivot.add(bow);
  }

  // Arms
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(-0.33, 1.28, 0);
  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(0.33, 1.28, 0);

  const armGeo = new THREE.BoxGeometry(0.15, 0.52, 0.15);
  const handGeo = new THREE.BoxGeometry(0.13, 0.13, 0.13);

  const lArm = new THREE.Mesh(armGeo, shirtMat);
  lArm.position.y = -0.24;
  const lHand = new THREE.Mesh(handGeo, skinMat);
  lHand.position.y = -0.52;
  leftArmPivot.add(lArm, lHand);

  const rArm = new THREE.Mesh(armGeo, shirtMat);
  rArm.position.y = -0.24;
  const rHand = new THREE.Mesh(handGeo, skinMat);
  rHand.position.y = -0.52;
  rightArmPivot.add(rArm, rHand);

  bodyPivot.add(leftArmPivot, rightArmPivot);

  // Head
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.54, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.34), skinMat);
  headGroup.add(head);

  const eyeGeo = new THREE.BoxGeometry(0.055, 0.06, 0.04);
  const lEye = new THREE.Mesh(eyeGeo, eyeMat);
  lEye.position.set(-0.08, 0.03, 0.17);
  const rEye = new THREE.Mesh(eyeGeo, eyeMat);
  rEye.position.set(0.08, 0.03, 0.17);
  headGroup.add(lEye, rEye);

  // Hair cap
  const hairTop = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.36), hairMat);
  hairTop.position.set(0, 0.16, -0.01);
  headGroup.add(hairTop);

  // Headwear
  const hatCol = style.hatColor ?? 0x2563eb;
  if (style.hatStyle === 'cap') {
    const capMat = makeTracked(hatCol, 0.72);
    const dome = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.12, 0.38), capMat);
    dome.position.set(0, 0.2, 0);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.04, 0.22), capMat);
    brim.position.set(0, 0.14, 0.22);
    headGroup.add(dome, brim);
  } else if (style.hatStyle === 'beanie') {
    const beanieMat = makeTracked(hatCol, 0.9);
    const dome = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.18, 0.38), beanieMat);
    dome.position.set(0, 0.21, 0);
    const pom = new THREE.Mesh(new THREE.DodecahedronGeometry(0.08, 0), createFlatMat(tracker, 0xf8fafc, 0.9));
    pom.position.set(0, 0.34, 0);
    headGroup.add(dome, pom);
  } else if (style.hatStyle === 'police_cap') {
    const navyMat = makeTracked(0x172554, 0.65);
    const badgeMat = createFlatMat(tracker, 0xfacc15, 0.3, 0.75, 0xf59e0b, 0.2);
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.4), navyMat);
    crown.position.set(0, 0.22, 0);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.04, 0.22), createFlatMat(tracker, 0x0f172a, 0.3));
    visor.position.set(0, 0.15, 0.22);
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.04), badgeMat);
    badge.position.set(0, 0.21, 0.2);
    headGroup.add(crown, visor, badge);
  } else if (style.hatStyle === 'headband') {
    const bandMat = createFlatMat(tracker, hatCol, 0.75);
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.08, 0.37), bandMat);
    band.position.set(0, 0.1, 0);
    headGroup.add(band);
  }

  // Spinning KO Stars Halo
  const koHaloGroup = new THREE.Group();
  koHaloGroup.position.set(0, 0.34, 0);
  koHaloGroup.visible = false;
  const starMat = createFlatMat(tracker, 0xfde047, 0.3, 0.1, 0xfacc15, 0.85);
  const starGeo = new THREE.OctahedronGeometry(0.075, 0);
  for (let i = 0; i < 4; i++) {
    const angle = (i * Math.PI * 2) / 4;
    const star = new THREE.Mesh(starGeo, starMat);
    star.position.set(Math.cos(angle) * 0.28, 0, Math.sin(angle) * 0.28);
    koHaloGroup.add(star);
  }
  headGroup.add(koHaloGroup);
  bodyPivot.add(headGroup);

  return {
    root,
    bodyPivot,
    headGroup,
    leftArmPivot,
    rightArmPivot,
    leftLegPivot,
    rightLegPivot,
    koHaloGroup,
    hurtMaterials,
  };
}

export class InteriorManager {
  private readonly scene: THREE.Scene;
  private readonly roomRoot = new THREE.Group();

  private phase: InteriorPhase = 'outside';
  private fadeAlpha = 0;
  private currentDoorway: BuildingDoorway | null = null;
  private pendingEnterDoorway: BuildingDoorway | null = null;

  private stations: InteractiveStation[] = [];
  private props: InteriorProp[] = [];
  private npcs: InteriorNpc[] = [];
  private animatedGlows: AnimatedGlowTarget[] = [];
  private resources: RoomResourceTracker = { materials: [], textures: [] };

  private elapsedTime = 0;
  private hotelBellRings = 0;
  private hideSpotPos: THREE.Vector3 | null = null;
  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpLocalHit = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.roomRoot.name = 'PocketInteriorRoomRoot';
    this.roomRoot.position.set(0, INTERIOR_FLOOR_Y, 0);
    this.roomRoot.visible = false;
    this.scene.add(this.roomRoot);
  }

  public isInside(): boolean {
    return this.phase === 'inside' || this.phase === 'fading_in_exit';
  }

  public isTransitioning(): boolean {
    return this.phase === 'fading_in_enter' || this.phase === 'fading_in_exit';
  }

  public getFadeAlpha(): number {
    return this.fadeAlpha;
  }

  public getInteriorBounds(): InteriorBounds | null {
    if (!this.isInside()) return null;
    return {
      minX: -6.5,
      maxX: 6.5,
      minZ: -5.4,
      maxZ: 5.4,
      floorY: INTERIOR_FLOOR_Y,
      ceilingY: INTERIOR_FLOOR_Y + ROOM_HEIGHT,
    };
  }

  public getCurrentLabel(): string | null {
    return this.currentDoorway ? this.currentDoorway.label : null;
  }

  public getCurrentDoorway(): BuildingDoorway | null {
    return this.currentDoorway;
  }

  public getNearestDoorway(
    playerPos: THREE.Vector3,
    doorways: BuildingDoorway[],
    isHouseIntact: (idx: number) => boolean,
    maxDist = 2.8
  ): BuildingDoorway | null {
    if (this.isInside() || this.isTransitioning()) return null;
    let best: BuildingDoorway | null = null;
    let bestDistSq = maxDist * maxDist;

    for (let i = 0; i < doorways.length; i++) {
      const d = doorways[i];
      if (d.kind === 'house' && d.houseIndex !== undefined && !isHouseIntact(d.houseIndex)) {
        continue;
      }
      if (Math.abs(playerPos.y - d.entryPos.y) > 2.6) {
        continue;
      }
      const dx = playerPos.x - d.entryPos.x;
      const dz = playerPos.z - d.entryPos.z;
      const distSq = dx * dx + dz * dz;
      if (distSq <= bestDistSq) {
        bestDistSq = distSq;
        best = d;
      }
    }
    return best;
  }

  public beginEnter(doorway: BuildingDoorway): boolean {
    if (this.phase !== 'outside' || this.fadeAlpha > 0.15) return false;
    this.pendingEnterDoorway = doorway;
    this.phase = 'fading_in_enter';
    return true;
  }

  public beginExit(): boolean {
    if (this.phase !== 'inside' || this.fadeAlpha > 0.15) return false;
    this.phase = 'fading_in_exit';
    return true;
  }

  public forceExitImmediate(): void {
    this.clearCurrentRoom();
    this.currentDoorway = null;
    this.pendingEnterDoorway = null;
    this.phase = 'outside';
    this.fadeAlpha = 0;
  }

  public getInteriorPrompt(playerPos: THREE.Vector3): string | null {
    if (this.phase !== 'inside') return null;

    const lx = playerPos.x;
    const lz = playerPos.z;

    if (lz > EXIT_DOOR_Z && Math.abs(lx) < EXIT_DOOR_HALF_X) {
      return '🚪 [E] Exit to Street';
    }

    let bestStation: InteractiveStation | null = null;
    let bestDist = STATION_INTERACT_RANGE;
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      const dist = Math.hypot(lx - st.localPos.x, lz - st.localPos.z);
      if (dist <= bestDist) {
        bestDist = dist;
        bestStation = st;
      }
    }
    if (bestStation) {
      return bestStation.prompt;
    }

    // Special hint near Gym Heavy Punching Bag
    for (let i = 0; i < this.props.length; i++) {
      const prop = this.props[i];
      if (prop.kind === 'punching_bag') {
        const dist = Math.hypot(lx - prop.group.position.x, lz - prop.group.position.z);
        if (dist <= 2.4) {
          return '🥊 [F] Punch Heavy Bag — +15 Stamina!';
        }
      }
    }

    return null;
  }

  public tryInteractInside(
    playerPos: THREE.Vector3,
    ctx: InteriorActionContext,
    onBeginExit: () => void
  ): boolean {
    if (this.phase !== 'inside' || this.fadeAlpha > 0.15) return false;

    const lx = playerPos.x;
    const lz = playerPos.z;

    // 1. Check Exit Door first
    if (lz > EXIT_DOOR_Z && Math.abs(lx) < EXIT_DOOR_HALF_X) {
      if (this.beginExit()) {
        onBeginExit();
        return true;
      }
      return false;
    }

    // 2. Check nearest Interactive Station within 2.4m
    let bestStation: InteractiveStation | null = null;
    let bestDist = STATION_INTERACT_RANGE;
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      const dist = Math.hypot(lx - st.localPos.x, lz - st.localPos.z);
      if (dist <= bestDist) {
        bestDist = dist;
        bestStation = st;
      }
    }

    if (bestStation) {
      if (bestStation.cooldownTimer > 0) {
        ctx.showToast('Hold on a sec, mate!', 'info');
        return true;
      }
      bestStation.cooldownTimer = bestStation.cooldown;
      bestStation.onInteract(ctx);
      return true;
    }

    return false;
  }

  public handlePunchInside(
    hitPos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    damage: number,
    knockback: number,
    ctx: InteriorActionContext
  ): { hitProp: boolean; hitNpc: boolean } {
    if (this.phase !== 'inside') {
      return { hitProp: false, hitNpc: false };
    }

    this.tmpLocalHit.set(hitPos.x, hitPos.y - INTERIOR_FLOOR_Y, hitPos.z);

    let hitProp = false;
    let hitNpc = false;
    const dirX = forwardDir.x;
    const dirZ = forwardDir.z;
    const dirLen = Math.hypot(dirX, dirZ) || 1;
    const fx = dirX / dirLen;
    const fz = dirZ / dirLen;

    // 1. Check punchable props within 2.6m
    for (let i = 0; i < this.props.length; i++) {
      const prop = this.props[i];
      const px = prop.group.position.x;
      const pz = prop.group.position.z;
      const dist = Math.hypot(this.tmpLocalHit.x - px, this.tmpLocalHit.z - pz);
      if (dist > PUNCH_HIT_RANGE) continue;

      hitProp = true;

      if (prop.kind === 'punching_bag') {
        const imp = 5.4 + knockback * 0.25;
        // Pushing along +X swings bottom +X (+rotZ); pushing along +Z swings bottom +Z (-rotX)
        prop.swingVelZ += fx * imp;
        prop.swingVelX -= fz * imp;
        ctx.playSound('punch');
        if (prop.bagHitCooldown <= 0) {
          prop.bagHitCooldown = 0.65;
          ctx.refillStamina(15);
          this.tmpWorldPos.set(px, INTERIOR_FLOOR_Y + 1.85, pz);
          ctx.spawnPopup('🥊 +15 STAMINA!', this.tmpWorldPos.clone(), 'cyan');
          const gymNpc = this.npcs[0];
          if (gymNpc && gymNpc.state !== 'ko') {
            this.setNpcBubble(gymNpc, 'NICE JAB, BRO!! 💪', 'cheer', 2.6);
            gymNpc.waveTimer = 1.2;
          }
        }
      } else {
        const awayX = px - this.tmpLocalHit.x;
        const awayZ = pz - this.tmpLocalHit.z;
        const awayLen = Math.hypot(awayX, awayZ) || 1;
        const launchX = fx * 0.72 + (awayX / awayLen) * 0.28;
        const launchZ = fz * 0.72 + (awayZ / awayLen) * 0.28;
        const speed = Math.max(7.2, knockback * 0.78);

        prop.vel.set(launchX * speed, 3.8 + knockback * 0.22, launchZ * speed);
        prop.angVel.set(
          (Math.random() - 0.5) * 14,
          (Math.random() - 0.5) * 12,
          (Math.random() - 0.5) * 14
        );
        prop.settled = false;

        ctx.playSound('crash');
        ctx.adjustMenace(3);
        this.tmpWorldPos.set(px, INTERIOR_FLOOR_Y + 1.2, pz);
        ctx.spawnPopup(`💥 ${prop.label.toUpperCase()}!`, this.tmpWorldPos.clone(), 'gold');

        // Startle nearby awake NPCs
        for (let n = 0; n < this.npcs.length; n++) {
          const npc = this.npcs[n];
          if (npc.state !== 'ko') {
            npc.state = 'panicking';
            npc.panicTimer = Math.max(npc.panicTimer, 4.0);
            const quote = npc.propAngryQuotes[Math.floor(Math.random() * npc.propAngryQuotes.length)];
            this.setNpcBubble(npc, quote, 'furious', 3.0);
          }
        }
      }
    }

    // 2. Check indoor NPCs within 2.6m
    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      const dist = Math.hypot(this.tmpLocalHit.x - npc.localPos.x, this.tmpLocalHit.z - npc.localPos.z);
      if (dist > PUNCH_HIT_RANGE) continue;

      hitNpc = true;
      ctx.playSound('punch');
      ctx.playSound('gibberish');
      ctx.adjustMenace(8);

      npc.hitFlashTimer = 0.26;
      const kbSpeed = Math.max(5.5, knockback * 0.52);
      npc.vel.set(fx * kbSpeed, 0, fz * kbSpeed);
      npc.hp = Math.max(0, npc.hp - damage);

      this.tmpWorldPos.set(npc.localPos.x, INTERIOR_FLOOR_Y + 2.05, npc.localPos.z);

      if (npc.hp <= 0 && npc.state !== 'ko') {
        npc.state = 'ko';
        npc.koTimer = 11.0;
        npc.rig.koHaloGroup.visible = true;
        const quote = npc.koQuotes[Math.floor(Math.random() * npc.koQuotes.length)];
        this.setNpcBubble(npc, quote, 'panic', 3.8);
        ctx.spawnPopup('💫 KNOCKED OUT!', this.tmpWorldPos.clone(), 'red');
        ctx.showToast(`💫 Knocked out ${npc.name}! (+8 Menace)`, 'menace');
      } else if (npc.state !== 'ko') {
        npc.state = 'panicking';
        npc.panicTimer = 5.5;
        const quote = npc.panicQuotes[Math.floor(Math.random() * npc.panicQuotes.length)];
        this.setNpcBubble(npc, quote, 'panic', 3.0);
        ctx.spawnPopup(`-${Math.round(damage)} HP`, this.tmpWorldPos.clone(), 'red');
      }
    }

    return { hitProp, hitNpc };
  }

  public getActiveBubbles(): SpeechBubbleSource[] {
    if (!this.isInside()) return [];
    const out: SpeechBubbleSource[] = [];
    for (let i = 0; i < this.npcs.length; i++) {
      const b = this.npcs[i].bubble;
      if (b && b.ttl > 0) {
        out.push(b);
      }
    }
    return out;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    isCrouching: boolean,
    onTeleport: (pos: THREE.Vector3, yaw: number) => void,
    onMenaceCool?: (delta: number) => void
  ): void {
    const safeDt = Math.min(dt, 0.05);
    this.elapsedTime += safeDt;

    // 1. Fade Transition State Machine
    if (this.phase === 'fading_in_enter') {
      this.fadeAlpha = Math.min(1, this.fadeAlpha + safeDt / FADE_DURATION);
      if (this.fadeAlpha >= 1 && this.pendingEnterDoorway) {
        const doorway = this.pendingEnterDoorway;
        this.pendingEnterDoorway = null;
        this.currentDoorway = doorway;
        this.buildRoomForDoorway(doorway);
        this.roomRoot.visible = true;
        this.phase = 'inside';
        // Spawn near South exit door facing -Z (into the room!)
        onTeleport(new THREE.Vector3(0, INTERIOR_FLOOR_Y + 0.1, 4.3), Math.PI);
        // Trigger initial greeting bubble from primary NPC
        if (this.npcs.length > 0) {
          const primary = this.npcs[0];
          const greet = primary.greetQuotes[Math.floor(Math.random() * primary.greetQuotes.length)];
          const mood = doorway.kind === 'house' ? 'panic' : doorway.kind === 'police_lobby' ? 'police' : 'cheer';
          this.setNpcBubble(primary, greet, mood, 3.6);
          primary.waveTimer = 1.6;
        }
      }
    } else if (this.phase === 'inside') {
      if (this.fadeAlpha > 0) {
        this.fadeAlpha = Math.max(0, this.fadeAlpha - safeDt / FADE_DURATION);
      }
    } else if (this.phase === 'fading_in_exit') {
      this.fadeAlpha = Math.min(1, this.fadeAlpha + safeDt / FADE_DURATION);
      if (this.fadeAlpha >= 1) {
        const doorway = this.currentDoorway;
        this.clearCurrentRoom();
        this.currentDoorway = null;
        this.phase = 'outside';
        if (doorway) {
          onTeleport(doorway.entryPos.clone(), doorway.exitYaw);
        }
      }
    } else if (this.phase === 'outside') {
      if (this.fadeAlpha > 0) {
        this.fadeAlpha = Math.max(0, this.fadeAlpha - safeDt / FADE_DURATION);
      }
    }

    if (!this.isInside()) return;

    // 2. Cooldown timers on interactive stations
    for (let i = 0; i < this.stations.length; i++) {
      const st = this.stations[i];
      if (st.cooldownTimer > 0) {
        st.cooldownTimer = Math.max(0, st.cooldownTimer - safeDt);
      }
    }

    // 3. Cool menace fast when crouching/hiding indoors
    if (isCrouching && onMenaceCool) {
      let coolRate = MENACE_COOL_RATE;
      if (this.hideSpotPos) {
        const dHide = Math.hypot(playerPos.x - this.hideSpotPos.x, playerPos.z - this.hideSpotPos.z);
        if (dHide < 2.6) {
          coolRate = MENACE_COOL_RATE * 1.55;
        }
      }
      onMenaceCool(-coolRate * safeDt);
    }

    // 4. Animate ambient glows (fireplaces, TV flicker, arcade screen, jukebox, hotel bell)
    this.updateAnimatedGlows(safeDt);

    // 5. Step lightweight kinematic indoor props & swinging punching bag
    this.updateProps(safeDt);

    // 6. Animate indoor NPCs & speech bubbles
    this.updateNpcs(safeDt, playerPos);
  }

  public dispose(): void {
    this.forceExitImmediate();
    if (this.roomRoot.parent) {
      this.roomRoot.parent.remove(this.roomRoot);
    }
  }

  private setNpcBubble(
    npc: InteriorNpc,
    text: string,
    mood: SpeechBubbleSource['mood'],
    duration = 3.2
  ): void {
    npc.bubble = {
      id: `${npc.id}_${Math.floor(this.elapsedTime * 100)}`,
      text,
      worldPos: new THREE.Vector3(
        npc.localPos.x,
        INTERIOR_FLOOR_Y + (npc.state === 'ko' ? 0.85 : 2.15),
        npc.localPos.z
      ),
      mood,
      ttl: duration,
      maxTtl: duration,
    };
  }

  private updateAnimatedGlows(dt: number): void {
    const t = this.elapsedTime;
    for (let i = 0; i < this.animatedGlows.length; i++) {
      const g = this.animatedGlows[i];
      if (g.pulseBoost > 0) {
        g.pulseBoost = Math.max(0, g.pulseBoost - dt * 1.6);
      }

      if (g.kind === 'fire') {
        const flicker = Math.sin(t * 14.3) * 0.14 + Math.sin(t * 23.7) * 0.09 + Math.cos(t * 8.1) * 0.06;
        if (g.light) {
          g.light.intensity = Math.max(0.5, g.baseIntensity + flicker * 1.15);
        }
        if (g.mesh) {
          const s = 1.0 + flicker * 0.28;
          g.mesh.scale.set(1.0 + flicker * 0.12, s, 1.0 + flicker * 0.12);
          g.mesh.rotation.y = Math.sin(t * 5.2) * 0.25;
        }
      } else if (g.kind === 'tv') {
        const flick = Math.sin(t * 9.5) * 0.08 + Math.sin(t * 19.2) * 0.05;
        if (g.mat) {
          g.mat.emissiveIntensity = g.baseIntensity + flick;
        }
        if (g.light) {
          g.light.intensity = 0.7 + flick * 2.0;
        }
      } else if (g.kind === 'arcade') {
        const pulse = Math.sin(t * 6.0) * 0.15 + g.pulseBoost * 0.85;
        if (g.mat) {
          g.mat.emissiveIntensity = g.baseIntensity + pulse;
        }
      } else if (g.kind === 'jukebox') {
        const pulse = Math.sin(t * 5.5) * 0.2 + g.pulseBoost * 1.1;
        if (g.mat) {
          g.mat.emissiveIntensity = g.baseIntensity + pulse;
          if (g.pulseBoost > 0.02) {
            g.mat.emissive.setHSL((t * 0.6) % 1, 0.9, 0.55);
          }
        }
        if (g.light) {
          g.light.intensity = g.baseIntensity + pulse * 0.8;
        }
      } else if (g.kind === 'bell' && g.mesh) {
        g.mesh.position.y = g.baseY + Math.sin(g.pulseBoost * Math.PI) * 0.09;
      }
    }
  }

  private updateProps(dt: number): void {
    const minX = -ROOM_HALF_W + 0.48;
    const maxX = ROOM_HALF_W - 0.48;
    const minZ = -ROOM_HALF_D + 0.48;
    const maxZ = ROOM_HALF_D - 0.48;
    const maxY = ROOM_HEIGHT - 0.48;

    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.bagHitCooldown > 0) {
        p.bagHitCooldown = Math.max(0, p.bagHitCooldown - dt);
      }

      if (p.kind === 'punching_bag') {
        const stiffness = 17.5;
        const damping = 2.1;
        p.swingVelX += (-stiffness * p.swingX - damping * p.swingVelX) * dt;
        p.swingVelZ += (-stiffness * p.swingZ - damping * p.swingVelZ) * dt;
        p.swingX = THREE.MathUtils.clamp(p.swingX + p.swingVelX * dt, -1.05, 1.05);
        p.swingZ = THREE.MathUtils.clamp(p.swingZ + p.swingVelZ * dt, -1.05, 1.05);
        p.group.rotation.set(p.swingX, 0, p.swingZ);
        continue;
      }

      if (p.settled) continue;

      p.vel.y -= 18.0 * dt;
      p.group.position.x += p.vel.x * dt;
      p.group.position.y += p.vel.y * dt;
      p.group.position.z += p.vel.z * dt;

      p.group.rotation.x += p.angVel.x * dt;
      p.group.rotation.y += p.angVel.y * dt;
      p.group.rotation.z += p.angVel.z * dt;

      // Wall bounces
      if (p.group.position.x < minX) {
        p.group.position.x = minX;
        p.vel.x = Math.abs(p.vel.x) * 0.55;
      } else if (p.group.position.x > maxX) {
        p.group.position.x = maxX;
        p.vel.x = -Math.abs(p.vel.x) * 0.55;
      }

      if (p.group.position.z < minZ) {
        p.group.position.z = minZ;
        p.vel.z = Math.abs(p.vel.z) * 0.55;
      } else if (p.group.position.z > maxZ) {
        p.group.position.z = maxZ;
        p.vel.z = -Math.abs(p.vel.z) * 0.55;
      }

      if (p.group.position.y > maxY) {
        p.group.position.y = maxY;
        p.vel.y = -Math.abs(p.vel.y) * 0.45;
      }

      // Floor bounce & friction
      if (p.group.position.y <= p.restOffsetY) {
        p.group.position.y = p.restOffsetY;
        if (Math.abs(p.vel.y) > 1.2) {
          p.vel.y = -p.vel.y * 0.42;
        } else {
          p.vel.y = 0;
        }
        p.vel.x *= 0.78;
        p.vel.z *= 0.78;
        p.angVel.multiplyScalar(0.72);

        const speedSq = p.vel.lengthSq() + p.angVel.lengthSq() * 0.08;
        if (speedSq < 0.06 && p.vel.y === 0) {
          p.vel.set(0, 0, 0);
          p.angVel.set(0, 0, 0);
          p.settled = true;
        }
      }
    }
  }

  private updateNpcs(dt: number, playerPos: THREE.Vector3): void {
    const minX = -ROOM_HALF_W + 0.65;
    const maxX = ROOM_HALF_W - 0.65;
    const minZ = -ROOM_HALF_D + 0.65;
    const maxZ = ROOM_HALF_D - 0.65;

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      npc.animTime += dt;

      // Update speech bubble TTL & world pos
      if (npc.bubble) {
        npc.bubble.ttl -= dt;
        npc.bubble.worldPos.set(
          npc.localPos.x,
          INTERIOR_FLOOR_Y + (npc.state === 'ko' ? 0.85 : 2.15),
          npc.localPos.z
        );
        if (npc.bubble.ttl <= 0) {
          npc.bubble = null;
        }
      }

      // Red hurt flash
      if (npc.hitFlashTimer > 0) {
        npc.hitFlashTimer = Math.max(0, npc.hitFlashTimer - dt);
        const flash = npc.hitFlashTimer > 0 ? 0.65 : 0;
        for (let m = 0; m < npc.rig.hurtMaterials.length; m++) {
          const mat = npc.rig.hurtMaterials[m];
          mat.emissive.setHex(flash > 0 ? 0xff2222 : 0x000000);
          mat.emissiveIntensity = flash;
        }
      }

      // Knockback velocity damping & wall clamp
      if (npc.vel.lengthSq() > 0.001) {
        npc.localPos.x = THREE.MathUtils.clamp(npc.localPos.x + npc.vel.x * dt, minX, maxX);
        npc.localPos.z = THREE.MathUtils.clamp(npc.localPos.z + npc.vel.z * dt, minZ, maxZ);
        npc.vel.multiplyScalar(Math.pow(0.06, dt));
        if (npc.vel.lengthSq() < 0.01) npc.vel.set(0, 0, 0);
      }

      if (npc.state === 'ko') {
        npc.koTimer -= dt;
        npc.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(
          npc.rig.bodyPivot.rotation.x,
          -Math.PI * 0.48,
          Math.min(1, dt * 10)
        );
        npc.rig.bodyPivot.position.y = THREE.MathUtils.lerp(
          npc.rig.bodyPivot.position.y,
          0.18,
          Math.min(1, dt * 10)
        );
        npc.rig.koHaloGroup.visible = true;
        npc.rig.koHaloGroup.rotation.y += dt * 4.5;
        npc.rig.leftArmPivot.rotation.x = -0.3;
        npc.rig.rightArmPivot.rotation.x = -0.4;
        if (npc.koTimer <= 0) {
          npc.state = 'idle';
          npc.hp = npc.maxHp;
          npc.rig.koHaloGroup.visible = false;
          this.setNpcBubble(npc, 'Ugh... my head... what hit me?!', 'annoyed', 2.8);
        }
      } else if (npc.state === 'panicking') {
        npc.panicTimer -= dt;
        npc.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(npc.rig.bodyPivot.rotation.x, 0, Math.min(1, dt * 10));
        npc.rig.bodyPivot.position.y = Math.abs(Math.sin(npc.animTime * 14)) * 0.09;
        // Flail arms overhead in panic!
        npc.rig.leftArmPivot.rotation.x = -2.65 + Math.sin(npc.animTime * 18) * 0.42;
        npc.rig.rightArmPivot.rotation.x = -2.65 - Math.sin(npc.animTime * 18) * 0.42;
        npc.rig.leftArmPivot.rotation.z = 0.28;
        npc.rig.rightArmPivot.rotation.z = -0.28;
        npc.rig.headGroup.rotation.y = Math.sin(npc.animTime * 15) * 0.25;

        // Face player while panicking
        const dx = playerPos.x - npc.localPos.x;
        const dz = playerPos.z - npc.localPos.z;
        if (dx * dx + dz * dz > 0.04) {
          npc.yaw = Math.atan2(dx, dz);
        }

        if (npc.panicTimer <= 0) {
          npc.state = 'idle';
        }
      } else {
        // Idle / Friendly wave
        npc.rig.bodyPivot.rotation.x = THREE.MathUtils.lerp(npc.rig.bodyPivot.rotation.x, 0, Math.min(1, dt * 8));
        npc.rig.bodyPivot.position.y = Math.sin(npc.animTime * 2.6) * 0.025;
        npc.rig.leftArmPivot.rotation.z = 0.06;
        npc.rig.leftArmPivot.rotation.x = Math.sin(npc.animTime * 1.8) * 0.06;

        if (npc.waveTimer > 0) {
          npc.waveTimer = Math.max(0, npc.waveTimer - dt);
          npc.rig.rightArmPivot.rotation.x = -2.45;
          npc.rig.rightArmPivot.rotation.z = -0.35 + Math.sin(npc.animTime * 12) * 0.35;
        } else {
          npc.rig.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
            npc.rig.rightArmPivot.rotation.x,
            -Math.sin(npc.animTime * 1.8) * 0.06,
            Math.min(1, dt * 6)
          );
          npc.rig.rightArmPivot.rotation.z = -0.06;
        }

        // Gently turn head toward player
        const dx = playerPos.x - npc.localPos.x;
        const dz = playerPos.z - npc.localPos.z;
        const targetYaw = Math.atan2(dx, dz);
        const diff = Math.atan2(Math.sin(targetYaw - npc.baseYaw), Math.cos(targetYaw - npc.baseYaw));
        npc.yaw = npc.baseYaw + THREE.MathUtils.clamp(diff, -0.55, 0.55);
        npc.rig.headGroup.rotation.y = THREE.MathUtils.clamp(diff * 0.5, -0.55, 0.55);
      }

      npc.rig.root.position.set(npc.localPos.x, 0, npc.localPos.z);
      npc.rig.root.rotation.y = npc.yaw;
    }
  }

  private clearCurrentRoom(): void {
    this.roomRoot.visible = false;

    // Dispose all geometries inside roomRoot
    this.roomRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.geometry) {
        obj.geometry.dispose();
      }
    });

    while (this.roomRoot.children.length > 0) {
      this.roomRoot.remove(this.roomRoot.children[0]);
    }

    // Dispose room-owned materials & textures (never touch shared vertex-color cache)
    for (let i = 0; i < this.resources.materials.length; i++) {
      this.resources.materials[i].dispose();
    }
    for (let i = 0; i < this.resources.textures.length; i++) {
      this.resources.textures[i].dispose();
    }

    this.resources = { materials: [], textures: [] };
    this.stations = [];
    this.props = [];
    this.npcs = [];
    this.animatedGlows = [];
    this.hideSpotPos = null;
    this.hotelBellRings = 0;
  }

  private buildRoomForDoorway(doorway: BuildingDoorway): void {
    this.clearCurrentRoom();

    const rng = mulberry32((doorway.seed || 1) * 7919 + 1337);
    const staticGroup = new THREE.Group();
    staticGroup.name = 'InteriorStaticShell';
    this.roomRoot.add(staticGroup);

    const dynamicGroup = new THREE.Group();
    dynamicGroup.name = 'InteriorDynamicProps';
    this.roomRoot.add(dynamicGroup);

    const npcGroup = new THREE.Group();
    npcGroup.name = 'InteriorNpcs';
    this.roomRoot.add(npcGroup);

    const kind: InteriorKind = doorway.kind;

    // Dedicated warm indoor lights (zero cost outside because roomRoot is hidden/disposed!)
    const lightPreset = this.getLightPreset(kind);
    const hemi = new THREE.HemisphereLight(lightPreset.sky, lightPreset.ground, lightPreset.hemiIntensity);
    hemi.position.set(0, ROOM_HEIGHT, 0);
    this.roomRoot.add(hemi);

    const mainLight = new THREE.PointLight(lightPreset.mainColor, lightPreset.mainIntensity, 24, 1.25);
    mainLight.position.set(0, ROOM_HEIGHT - 0.55, -0.5);
    this.roomRoot.add(mainLight);

    // Build template-specific shell, furniture, stations, punchable props & NPCs
    switch (kind) {
      case 'servo':
        this.buildServoRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'house':
        this.buildHouseRoom(staticGroup, dynamicGroup, npcGroup, rng);
        break;
      case 'bar':
        this.buildBarRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'cafe':
        this.buildCafeRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'gym':
        this.buildGymRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'hotel':
        this.buildHotelRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'police_lobby':
        this.buildPoliceLobbyRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'chalet':
        this.buildChaletRoom(staticGroup, dynamicGroup, npcGroup);
        break;
      case 'summit_lodge':
        this.buildSummitLodgeRoom(staticGroup, dynamicGroup, npcGroup);
        break;
    }

    // Glowing Exit Door + Doormat on South Wall (inward-facing so third-person camera is never occluded!)
    this.buildExitDoor(staticGroup);

    // Merge all eligible solid untextured static geometry into 1-3 draw calls!
    mergeStaticChildren(staticGroup, {
      castShadow: false,
      receiveShadow: true,
      freezeMatrix: true,
    });

    // Also merge each standard punchable prop's sub-meshes into 1 draw call per prop!
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      if (p.kind === 'standard') {
        mergeStaticChildren(p.group, { castShadow: false, receiveShadow: true });
      }
    }
  }

  private getLightPreset(kind: InteriorKind): {
    sky: number;
    ground: number;
    hemiIntensity: number;
    mainColor: number;
    mainIntensity: number;
  } {
    switch (kind) {
      case 'servo':
        return { sky: 0xfffdf5, ground: 0xb8c4cc, hemiIntensity: 1.05, mainColor: 0xfff7e0, mainIntensity: 12 };
      case 'bar':
        return { sky: 0xffd2a6, ground: 0x4a2e22, hemiIntensity: 0.72, mainColor: 0xffb36b, mainIntensity: 10 };
      case 'cafe':
        return { sky: 0xfff4e0, ground: 0x9c7b64, hemiIntensity: 0.95, mainColor: 0xffe4b8, mainIntensity: 11 };
      case 'gym':
        return { sky: 0xf1f5f9, ground: 0x64748b, hemiIntensity: 1.0, mainColor: 0xffffff, mainIntensity: 12 };
      case 'hotel':
        return { sky: 0xfff0d4, ground: 0x7c3a3a, hemiIntensity: 0.88, mainColor: 0xffdfa0, mainIntensity: 12 };
      case 'police_lobby':
        return { sky: 0xeaf4ff, ground: 0x7f8ea3, hemiIntensity: 1.0, mainColor: 0xf0f7ff, mainIntensity: 11.5 };
      case 'chalet':
        return { sky: 0xffe6c4, ground: 0x6b442a, hemiIntensity: 0.82, mainColor: 0xffcc88, mainIntensity: 9.5 };
      case 'summit_lodge':
        return { sky: 0xffe8cc, ground: 0x69422b, hemiIntensity: 0.86, mainColor: 0xffd394, mainIntensity: 10.5 };
      case 'house':
      default:
        return { sky: 0xfff5e4, ground: 0x8f7965, hemiIntensity: 0.94, mainColor: 0xffe8c2, mainIntensity: 11 };
    }
  }

  /**
   * Builds the 4 inward-facing room walls, ceiling, baseboards, ceiling beams, and patterned floor.
   * Outer walls & ceiling use inward-facing single-sided PlaneGeometry so a third-person camera
   * slightly outside the room boundary automatically sees through the back face without occlusion!
   */
  private buildRoomShell(
    staticGroup: THREE.Group,
    opts: {
      wallColor: number;
      wainscotColor: number;
      trimColor: number;
      ceilingColor: number;
      beamColor: number;
      floorStyle: 'checker' | 'planks' | 'rubber' | 'carpet';
      floorColorA: number;
      floorColorB: number;
      carpetBorderColor?: number;
    }
  ): void {
    const W = ROOM_HALF_W * 2;
    const D = ROOM_HALF_D * 2;
    const H = ROOM_HEIGHT;

    const wallMat = createFlatMat(this.resources, opts.wallColor, 0.88, 0.02);
    const wainscotMat = createFlatMat(this.resources, opts.wainscotColor, 0.82, 0.04);
    const trimMat = createFlatMat(this.resources, opts.trimColor, 0.72, 0.06);
    const ceilMat = createFlatMat(this.resources, opts.ceilingColor, 0.92, 0.02);
    const beamMat = createFlatMat(this.resources, opts.beamColor, 0.8, 0.05);

    // 1. Floor
    if (opts.floorStyle === 'checker') {
      const matA = createFlatMat(this.resources, opts.floorColorA, 0.72, 0.06);
      const matB = createFlatMat(this.resources, opts.floorColorB, 0.72, 0.06);
      const cols = 7;
      const rows = 6;
      const tileW = W / cols;
      const tileD = D / rows;
      const tileGeo = new THREE.BoxGeometry(tileW, 0.14, tileD);
      for (let ix = 0; ix < cols; ix++) {
        for (let iz = 0; iz < rows; iz++) {
          const tile = new THREE.Mesh(tileGeo, (ix + iz) % 2 === 0 ? matA : matB);
          tile.position.set(-ROOM_HALF_W + (ix + 0.5) * tileW, -0.07, -ROOM_HALF_D + (iz + 0.5) * tileD);
          tile.receiveShadow = true;
          staticGroup.add(tile);
        }
      }
    } else if (opts.floorStyle === 'planks') {
      const matA = createFlatMat(this.resources, opts.floorColorA, 0.78, 0.04);
      const matB = createFlatMat(this.resources, opts.floorColorB, 0.8, 0.04);
      const plankCount = 10;
      const plankD = D / plankCount;
      const plankGeo = new THREE.BoxGeometry(W, 0.14, plankD - 0.02);
      for (let i = 0; i < plankCount; i++) {
        const plank = new THREE.Mesh(plankGeo, i % 2 === 0 ? matA : matB);
        plank.position.set(0, -0.07, -ROOM_HALF_D + (i + 0.5) * plankD);
        plank.receiveShadow = true;
        staticGroup.add(plank);
      }
    } else if (opts.floorStyle === 'rubber') {
      const base = new THREE.Mesh(
        new THREE.BoxGeometry(W, 0.14, D),
        createFlatMat(this.resources, opts.floorColorA, 0.92, 0.02)
      );
      base.position.set(0, -0.07, 0);
      staticGroup.add(base);
      // Yellow gym floor lane borders
      const stripeMat = createFlatMat(this.resources, opts.floorColorB, 0.65, 0.05);
      const stripeN = new THREE.Mesh(new THREE.BoxGeometry(W - 1.6, 0.02, 0.16), stripeMat);
      stripeN.position.set(0, 0.005, -4.6);
      const stripeS = new THREE.Mesh(new THREE.BoxGeometry(W - 1.6, 0.02, 0.16), stripeMat);
      stripeS.position.set(0, 0.005, 4.4);
      const centerRing = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.02, 2.6), createFlatMat(this.resources, 0x3b4252, 0.9));
      centerRing.position.set(0.4, 0.004, -0.6);
      staticGroup.add(stripeN, stripeS, centerRing);
    } else {
      // Plush carpet with gold border trim
      const carpetBase = new THREE.Mesh(
        new THREE.BoxGeometry(W, 0.14, D),
        createFlatMat(this.resources, opts.floorColorA, 0.95, 0.01)
      );
      carpetBase.position.set(0, -0.07, 0);
      staticGroup.add(carpetBase);

      const borderMat = createFlatMat(this.resources, opts.carpetBorderColor ?? opts.floorColorB, 0.72, 0.12);
      const bN = new THREE.Mesh(new THREE.BoxGeometry(W - 1.4, 0.02, 0.22), borderMat);
      bN.position.set(0, 0.008, -ROOM_HALF_D + 0.85);
      const bS = new THREE.Mesh(new THREE.BoxGeometry(W - 1.4, 0.02, 0.22), borderMat);
      bS.position.set(0, 0.008, ROOM_HALF_D - 0.85);
      const bW = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.02, D - 1.5), borderMat);
      bW.position.set(-ROOM_HALF_W + 0.85, 0.008, 0);
      const bE = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.02, D - 1.5), borderMat);
      bE.position.set(ROOM_HALF_W - 0.85, 0.008, 0);
      staticGroup.add(bN, bS, bW, bE);
    }

    // 2. Four Inward-Facing Walls (single-sided planes so camera never gets occluded!)
    const addInwardWall = (
      width: number,
      px: number,
      pz: number,
      rotY: number
    ): void => {
      const upper = new THREE.Mesh(new THREE.PlaneGeometry(width, H), wallMat);
      upper.position.set(px, H * 0.5, pz);
      upper.rotation.y = rotY;
      staticGroup.add(upper);

      // Lower wainscot band offset slightly inward (0.015m)
      const inX = Math.sin(rotY) * 0.015;
      const inZ = Math.cos(rotY) * 0.015;
      const wainscot = new THREE.Mesh(new THREE.PlaneGeometry(width, 1.12), wainscotMat);
      wainscot.position.set(px + inX, 0.56, pz + inZ);
      wainscot.rotation.y = rotY;
      staticGroup.add(wainscot);

      // Baseboard & dado rail trim
      const baseStrip = new THREE.Mesh(new THREE.PlaneGeometry(width, 0.16), trimMat);
      baseStrip.position.set(px + inX * 1.8, 0.08, pz + inZ * 1.8);
      baseStrip.rotation.y = rotY;
      const dadoStrip = new THREE.Mesh(new THREE.PlaneGeometry(width, 0.09), trimMat);
      dadoStrip.position.set(px + inX * 1.8, 1.13, pz + inZ * 1.8);
      dadoStrip.rotation.y = rotY;
      staticGroup.add(baseStrip, dadoStrip);
    };

    // North wall (z = -6, faces +Z, rotY = 0)
    addInwardWall(W, 0, -ROOM_HALF_D, 0);
    // South wall (z = +6, faces -Z, rotY = Math.PI)
    addInwardWall(W, 0, ROOM_HALF_D, Math.PI);
    // West wall (x = -7, faces +X, rotY = +Math.PI/2)
    addInwardWall(D, -ROOM_HALF_W, 0, Math.PI * 0.5);
    // East wall (x = +7, faces -X, rotY = -Math.PI/2)
    addInwardWall(D, ROOM_HALF_W, 0, -Math.PI * 0.5);

    // 3. Inward-Facing Ceiling + Exposed Structural Beams
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, D), ceilMat);
    ceiling.position.set(0, H, 0);
    ceiling.rotation.x = Math.PI * 0.5;
    staticGroup.add(ceiling);

    for (const bz of [-3.6, 0, 3.6]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(W - 0.1, 0.22, 0.28), beamMat);
      beam.position.set(0, H - 0.11, bz);
      staticGroup.add(beam);
    }

    // Ceiling fixture housing
    const lampShade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.62, 0.22, 8),
      createFlatMat(this.resources, 0xfff3c4, 0.35, 0.1, 0xffe4a0, 0.65)
    );
    lampShade.position.set(0, H - 0.35, -0.5);
    staticGroup.add(lampShade);
  }

  private buildExitDoor(staticGroup: THREE.Group): void {
    const zDoor = ROOM_HALF_D - 0.03;

    // Inward-facing door panel & frame on South wall
    const frameMat = createFlatMat(this.resources, 0x1e293b, 0.65, 0.2);
    const doorMat = createFlatMat(this.resources, 0x475569, 0.72, 0.15);
    const handleMat = createFlatMat(this.resources, 0xfacc15, 0.28, 0.8);

    const doorFrame = new THREE.Mesh(new THREE.PlaneGeometry(2.15, 2.75), frameMat);
    doorFrame.position.set(0, 1.375, zDoor);
    doorFrame.rotation.y = Math.PI;
    staticGroup.add(doorFrame);

    const doorLeaf = new THREE.Mesh(new THREE.PlaneGeometry(1.85, 2.55), doorMat);
    doorLeaf.position.set(0, 1.275, zDoor - 0.02);
    doorLeaf.rotation.y = Math.PI;
    staticGroup.add(doorLeaf);

    const doorWindow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.25, 0.95),
      createFlatMat(this.resources, 0x7dd3fc, 0.2, 0.1, 0x38bdf8, 0.45)
    );
    doorWindow.position.set(0, 1.82, zDoor - 0.035);
    doorWindow.rotation.y = Math.PI;
    staticGroup.add(doorWindow);

    const pushBar = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.08, 0.06), handleMat);
    pushBar.position.set(0, 1.05, zDoor - 0.05);
    staticGroup.add(pushBar);

    // Glowing Green EXIT sign above the door
    const exitTex = createSignTexture(
      256,
      96,
      (ctx, w, h) => {
        ctx.fillStyle = '#065f46';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 8;
        ctx.strokeRect(4, 4, w - 8, h - 8);
        ctx.fillStyle = '#ecfdf5';
        ctx.font = 'bold 46px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🚪 EXIT', w / 2, h / 2 + 2);
      },
      this.resources
    );
    const exitSign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 0.56),
      createSignMat(this.resources, exitTex, 0x10b981, 0x34d399, 0.75)
    );
    exitSign.position.set(0, 3.12, zDoor - 0.03);
    exitSign.rotation.y = Math.PI;
    staticGroup.add(exitSign);

    // Glowing welcome/exit mat on floor
    const matMesh = new THREE.Mesh(
      new THREE.BoxGeometry(2.3, 0.035, 1.05),
      createFlatMat(this.resources, 0x10b981, 0.85, 0.05, 0x059669, 0.28)
    );
    matMesh.position.set(0, 0.018, ROOM_HALF_D - 0.72);
    staticGroup.add(matMesh);
  }

  private addWallBanner(
    staticGroup: THREE.Group,
    width: number,
    height: number,
    pos: [number, number, number],
    rotY: number,
    bgColor: string,
    borderColor: string,
    title: string,
    subtitle: string,
    emissiveHex = 0x000000,
    emissiveIntensity = 0
  ): THREE.Mesh {
    const tex = createSignTexture(
      512,
      192,
      (ctx, w, h) => {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 10;
        ctx.strokeRect(8, 8, w - 16, h - 16);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 42px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, w / 2, subtitle ? h * 0.4 : h * 0.5);
        if (subtitle) {
          ctx.fillStyle = borderColor;
          ctx.font = 'bold 26px sans-serif';
          ctx.fillText(subtitle, w / 2, h * 0.74);
        }
      },
      this.resources
    );
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      createSignMat(this.resources, tex, 0x1e293b, emissiveHex, emissiveIntensity)
    );
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.y = rotY;
    staticGroup.add(mesh);
    return mesh;
  }

  private registerProp(
    dynamicGroup: THREE.Group,
    id: string,
    label: string,
    group: THREE.Group,
    x: number,
    y: number,
    z: number,
    restOffsetY = 0,
    radius = 0.55
  ): InteriorProp {
    group.position.set(x, y, z);
    dynamicGroup.add(group);
    const prop: InteriorProp = {
      id,
      label,
      kind: 'standard',
      group,
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      restOffsetY,
      radius,
      settled: true,
      swingX: 0,
      swingZ: 0,
      swingVelX: 0,
      swingVelZ: 0,
      bagHitCooldown: 0,
    };
    this.props.push(prop);
    return prop;
  }

  private registerNpc(
    npcGroup: THREE.Group,
    config: {
      id: string;
      name: string;
      x: number;
      z: number;
      yaw: number;
      style: NpcStyleOptions;
      greetQuotes: string[];
      panicQuotes: string[];
      koQuotes: string[];
      propAngryQuotes: string[];
    }
  ): InteriorNpc {
    const rig = buildNpcRig(config.style, this.resources);
    rig.root.position.set(config.x, 0, config.z);
    rig.root.rotation.y = config.yaw;
    npcGroup.add(rig.root);

    const npc: InteriorNpc = {
      id: config.id,
      name: config.name,
      rig,
      localPos: new THREE.Vector3(config.x, 0, config.z),
      vel: new THREE.Vector3(),
      baseYaw: config.yaw,
      yaw: config.yaw,
      hp: 60,
      maxHp: 60,
      state: 'idle',
      panicTimer: 0,
      koTimer: 0,
      hitFlashTimer: 0,
      waveTimer: 0,
      animTime: Math.random() * 6,
      greetQuotes: config.greetQuotes,
      panicQuotes: config.panicQuotes,
      koQuotes: config.koQuotes,
      propAngryQuotes: config.propAngryQuotes,
      bubble: null,
    };
    this.npcs.push(npc);
    return npc;
  }

  private makeBox(
    w: number,
    h: number,
    d: number,
    color: number,
    x: number,
    y: number,
    z: number,
    roughness = 0.78,
    metalness = 0.06,
    emissive = 0x000000,
    emissiveIntensity = 0
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      createFlatMat(this.resources, color, roughness, metalness, emissive, emissiveIntensity)
    );
    mesh.position.set(x, y, z);
    return mesh;
  }

  private makeCyl(
    rt: number,
    rb: number,
    h: number,
    color: number,
    x: number,
    y: number,
    z: number,
    segs = 8,
    roughness = 0.75,
    metalness = 0.1,
    emissive = 0x000000,
    emissiveIntensity = 0
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(rt, rb, h, segs),
      createFlatMat(this.resources, color, roughness, metalness, emissive, emissiveIntensity)
    );
    mesh.position.set(x, y, z);
    return mesh;
  }

  private buildPottedPlantGroup(potColor = 0xb45309): THREE.Group {
    const g = new THREE.Group();
    g.add(this.makeCyl(0.28, 0.2, 0.44, potColor, 0, 0.22, 0, 7));
    g.add(this.makeCyl(0.06, 0.08, 0.5, 0x6b4423, 0, 0.62, 0, 6));
    const leafColors = [0x15803d, 0x16a34a, 0x22c55e];
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      const leaf = this.makeBox(0.18, 0.06, 0.58, leafColors[i % leafColors.length], Math.cos(a) * 0.24, 0.94 + (i % 2) * 0.12, Math.sin(a) * 0.24);
      leaf.rotation.y = -a + Math.PI * 0.5;
      leaf.rotation.x = 0.35;
      g.add(leaf);
    }
    return g;
  }

  private buildChairGroup(woodColor: number, seatColor: number): THREE.Group {
    const g = new THREE.Group();
    g.add(this.makeBox(0.54, 0.08, 0.54, seatColor, 0, 0.46, 0));
    g.add(this.makeBox(0.54, 0.52, 0.08, woodColor, 0, 0.74, -0.23));
    for (const [lx, lz] of [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]]) {
      g.add(this.makeBox(0.07, 0.46, 0.07, woodColor, lx, 0.23, lz));
    }
    return g;
  }

  private buildStoolGroup(topColor: number): THREE.Group {
    const g = new THREE.Group();
    g.add(this.makeCyl(0.24, 0.24, 0.1, topColor, 0, 0.76, 0, 8));
    g.add(this.makeCyl(0.05, 0.07, 0.72, 0x475569, 0, 0.36, 0, 6, 0.4, 0.6));
    g.add(this.makeCyl(0.24, 0.26, 0.05, 0x334155, 0, 0.025, 0, 8, 0.4, 0.6));
    return g;
  }

  private buildLampGroup(shadeColor: number): THREE.Group {
    const g = new THREE.Group();
    g.add(this.makeCyl(0.24, 0.28, 0.07, 0x475569, 0, 0.035, 0, 8, 0.4, 0.5));
    g.add(this.makeCyl(0.04, 0.04, 1.45, 0x94a3b8, 0, 0.76, 0, 6, 0.4, 0.6));
    g.add(this.makeCyl(0.2, 0.34, 0.36, shadeColor, 0, 1.56, 0, 8, 0.5, 0.05));
    return g;
  }

  // =========================================================================
  // 1. SERVO ROOM
  // =========================================================================
  private buildServoRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0xf4f1e8,
      wainscotColor: 0xf59e0b,
      trimColor: 0xdc2626,
      ceilingColor: 0xe2e8f0,
      beamColor: 0x94a3b8,
      floorStyle: 'checker',
      floorColorA: 0xf1f5f9,
      floorColorB: 0x3b6070,
    });

    this.addWallBanner(
      staticGroup,
      5.2,
      1.25,
      [-0.6, 3.2, -ROOM_HALF_D + 0.06],
      0,
      '#b91c1c',
      '#fbbf24',
      'SUBURB SERVO 24/7',
      'HOT PIES • DARE ICED COFFEE • SNACKS',
      0xf59e0b,
      0.22
    );

    // Checkout Counter
    staticGroup.add(this.makeBox(4.2, 1.04, 1.05, 0x334155, -1.6, 0.52, -3.55));
    staticGroup.add(this.makeBox(4.36, 0.1, 1.18, 0xf8fafc, -1.6, 1.08, -3.55));
    // Cash register
    staticGroup.add(this.makeBox(0.54, 0.34, 0.42, 0x1e293b, -2.5, 1.28, -3.5));

    // Glowing Pie Warmer on right side of counter
    staticGroup.add(this.makeBox(1.1, 0.72, 0.62, 0xb91c1c, -0.45, 1.48, -3.52, 0.45, 0.3));
    const warmerGlass = this.makeBox(0.96, 0.5, 0.66, 0xfde047, -0.45, 1.48, -3.52, 0.25, 0.05, 0xf59e0b, 0.8);
    staticGroup.add(warmerGlass);
    for (let i = 0; i < 3; i++) {
      staticGroup.add(this.makeCyl(0.11, 0.09, 0.09, 0xd97706, -0.75 + i * 0.3, 1.32, -3.45, 6));
    }

    // Iced Coffee Fridge against North wall
    staticGroup.add(this.makeBox(2.0, 2.35, 0.9, 0x1e3a8a, 2.4, 1.175, -5.3, 0.4, 0.2));
    const fridgeDoor = this.makeBox(1.74, 1.85, 0.08, 0xbae6fd, 2.4, 1.25, -4.83, 0.2, 0.1, 0x38bdf8, 0.55);
    staticGroup.add(fridgeDoor);

    // 2 Snack Shelving Aisles on West side
    const snackCols = [0xef4444, 0x3b82f6, 0x22c55e, 0xfacc15, 0xa855f7];
    for (const sz of [-0.6, 2.0]) {
      staticGroup.add(this.makeBox(3.4, 1.75, 0.72, 0x475569, -4.7, 0.875, sz));
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 5; c++) {
          staticGroup.add(
            this.makeBox(0.45, 0.28, 0.32, snackCols[(r * 2 + c) % snackCols.length], -5.9 + c * 0.6, 0.48 + r * 0.45, sz + 0.28)
          );
        }
      }
    }

    // Retro "BIN BLASTER" Arcade Cabinet on East wall
    const arcX = 5.4;
    const arcZ = -2.2;
    staticGroup.add(this.makeBox(1.05, 2.15, 1.0, 0x312e81, arcX, 1.075, arcZ, 0.5, 0.15));
    staticGroup.add(this.makeBox(0.95, 0.16, 0.45, 0x1e1b4b, arcX - 0.32, 1.0, arcZ));
    staticGroup.add(this.makeCyl(0.04, 0.04, 0.18, 0xef4444, arcX - 0.48, 1.16, arcZ - 0.15, 6));
    const arcadeTex = createSignTexture(
      256,
      192,
      (ctx, w, h) => {
        ctx.fillStyle = '#090b1a';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#22d3ee';
        ctx.font = 'bold 28px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('BIN BLASTER', w / 2, 46);
        ctx.fillStyle = '#facc15';
        ctx.fillRect(42, 76, 36, 48);
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(172, 82, 40, 40);
        ctx.fillStyle = '#4ade80';
        ctx.font = 'bold 20px monospace';
        ctx.fillText('PRESS [E] TO PLAY', w / 2, 162);
      },
      this.resources
    );
    const arcadeMat = createSignMat(this.resources, arcadeTex, 0x22d3ee, 0x38bdf8, 0.72);
    const arcadeScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.64), arcadeMat);
    arcadeScreen.position.set(arcX - 0.52, 1.48, arcZ);
    arcadeScreen.rotation.y = -Math.PI * 0.5;
    staticGroup.add(arcadeScreen);
    const arcadeGlow: AnimatedGlowTarget = {
      kind: 'arcade',
      mat: arcadeMat,
      baseIntensity: 0.72,
      baseY: 1.48,
      pulseBoost: 0,
    };
    this.animatedGlows.push(arcadeGlow);

    // Servo Clerk NPC
    const clerk = this.registerNpc(npcGroup, {
      id: 'npc_servo_clerk',
      name: 'Servo Clerk',
      x: -1.6,
      z: -4.65,
      yaw: 0,
      style: {
        shirtColor: 0xf59e0b,
        pantsColor: 0x1e293b,
        skinColor: 0xf3c6a5,
        hairColor: 0x451a03,
        hatStyle: 'cap',
        hatColor: 0xdc2626,
      },
      greetQuotes: [
        "G'day legend! Fresh pies just came out!",
        'Iced coffee & meat pie combo only $15, mate!',
      ],
      panicQuotes: [
        'OI! PUT THE FISTS DOWN, MATE!!',
        'DON’T MAKE ME PRESS THE SILENT ALARM!!',
        'RIGHT IN THE SMOKO!!',
      ],
      koQuotes: ['Ugh... tell the manager... pie warmer needs checking...'],
      propAngryQuotes: [
        'OI! YOU BREAK THOSE CHIPS, YOU BUY EM!!',
        'NOT THE CHIKO ROLL STANDEE!!',
      ],
    });

    // Interactive Stations
    this.stations.push(
      {
        id: 'servo_counter',
        localPos: new THREE.Vector3(-1.6, 0, -2.3),
        prompt: '🥧☕ [E] Buy Pie & Iced Coffee ($15) — +60 HP & Full Stamina',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(15)) {
            ctx.showToast('Need $15 for the Pie & Iced Coffee combo!', 'info');
            this.setNpcBubble(clerk, 'No tick, mate — $15 flat!', 'annoyed', 2.8);
            return;
          }
          ctx.healPlayer(60);
          ctx.refillStamina(999);
          ctx.playSound('cash');
          ctx.playSound('heal');
          ctx.spawnPopup('+60 HP • FULL STAMINA', new THREE.Vector3(-1.6, INTERIOR_FLOOR_Y + 1.9, -2.9), 'green');
          ctx.showToast('🥧☕ Piping hot servo pie & Iced Coffee! (+60 HP)', 'cash');
          if (clerk.state !== 'ko') {
            this.setNpcBubble(clerk, "Careful mate, that pie's hotter than the sun!", 'cheer', 3.0);
          }
        },
      },
      {
        id: 'servo_arcade',
        localPos: new THREE.Vector3(4.3, 0, -2.2),
        prompt: '🕹️ [E] Play Bin Blaster — Free +40 Stamina!',
        cooldown: 3.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          arcadeGlow.pulseBoost = 1.0;
          ctx.refillStamina(40);
          ctx.playSound('arcade');
          ctx.spawnPopup('HIGH SCORE! +40 STAMINA', new THREE.Vector3(5.0, INTERIOR_FLOOR_Y + 2.0, -2.2), 'cyan');
          ctx.showToast('🕹️ NEW HIGH SCORE on BIN BLASTER! (+40 Stamina)', 'info');
          if (clerk.state !== 'ko') {
            this.setNpcBubble(clerk, "Whoa! You just beat Bazza's high score!", 'cheer', 3.0);
          }
        },
      }
    );

    // Punchable Props
    const makeSnackRack = (col: number): THREE.Group => {
      const g = new THREE.Group();
      g.add(this.makeBox(0.82, 1.32, 0.56, 0x334155, 0, 0.66, 0));
      g.add(this.makeBox(0.7, 0.34, 0.44, col, 0, 1.05, 0.1));
      g.add(this.makeBox(0.7, 0.34, 0.44, 0xfacc15, 0, 0.56, 0.1));
      return g;
    };
    this.registerProp(dynamicGroup, 'servo_rack_1', 'Snack Rack', makeSnackRack(0xef4444), 1.7, 0, 0.8);
    this.registerProp(dynamicGroup, 'servo_rack_2', 'Chip Display', makeSnackRack(0x3b82f6), 3.4, 0, 1.9);

    const chipBox = new THREE.Group();
    chipBox.add(this.makeBox(0.68, 0.52, 0.58, 0xd97706, 0, 0.26, 0));
    chipBox.add(this.makeBox(0.58, 0.42, 0.48, 0xf59e0b, 0.04, 0.72, -0.02));
    this.registerProp(dynamicGroup, 'servo_chips', 'Chip Boxes', chipBox, -1.8, 0, 1.3);

    const standee = new THREE.Group();
    standee.add(this.makeBox(0.74, 1.55, 0.1, 0xfef08a, 0, 0.78, 0));
    standee.add(this.makeBox(0.58, 0.42, 0.14, 0xdc2626, 0, 1.15, 0));
    standee.add(this.makeBox(0.46, 0.12, 0.45, 0x475569, 0, 0.06, 0));
    this.registerProp(dynamicGroup, 'servo_standee', 'Promo Standee', standee, 4.7, 0, 1.4);
  }

  // =========================================================================
  // 2. SUBURBAN HOUSE ROOM (Seeded per house!)
  // =========================================================================
  private buildHouseRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group,
    rng: () => number
  ): void {
    const wallPalettes = [
      { wall: 0xfef3c7, wainscot: 0xd6bfa3, trim: 0x78350f },
      { wall: 0xdcfce7, wainscot: 0x86b394, trim: 0x166534 },
      { wall: 0xe0f2fe, wainscot: 0x93b7d4, trim: 0x1e3a8a },
      { wall: 0xffedd5, wainscot: 0xd9a982, trim: 0x9a3412 },
      { wall: 0xf3e8ff, wainscot: 0xb9a2cc, trim: 0x581c87 },
      { wall: 0xf1f5f9, wainscot: 0x94a3b8, trim: 0x334155 },
    ];
    const pal = pick(wallPalettes, rng);
    const couchColor = pick([0x2563eb, 0xb91c1c, 0x059669, 0xd97706, 0x6d28d9], rng);
    const rugColor = pick([0xc2410c, 0x0f766e, 0x9f1239, 0x1d4ed8, 0xa16207], rng);
    const floorTone = pick(
      [
        [0xa16c40, 0x8f5d35],
        [0xb88652, 0xa67442],
        [0x7c5334, 0x6c462a],
        [0xc49a6c, 0xb28759],
      ],
      rng
    );

    this.buildRoomShell(staticGroup, {
      wallColor: pal.wall,
      wainscotColor: pal.wainscot,
      trimColor: pal.trim,
      ceilingColor: 0xfafaf9,
      beamColor: pal.trim,
      floorStyle: 'planks',
      floorColorA: floorTone[0],
      floorColorB: floorTone[1],
    });

    // Cozy living room rug
    staticGroup.add(this.makeBox(4.8, 0.03, 3.8, rugColor, -3.1, 0.015, -1.2));

    // Living room Couch (faces -Z toward TV)
    staticGroup.add(this.makeBox(3.1, 0.45, 1.05, couchColor, -3.2, 0.28, 0.65));
    staticGroup.add(this.makeBox(3.1, 0.56, 0.24, couchColor, -3.2, 0.72, 1.08));
    staticGroup.add(this.makeBox(0.28, 0.64, 1.08, couchColor, -4.64, 0.44, 0.65));
    staticGroup.add(this.makeBox(0.28, 0.64, 1.08, couchColor, -1.76, 0.44, 0.65));
    // Throw cushions
    staticGroup.add(this.makeBox(0.42, 0.36, 0.18, 0xfef08a, -4.1, 0.68, 0.85));
    staticGroup.add(this.makeBox(0.42, 0.36, 0.18, 0xfef08a, -2.3, 0.68, 0.85));

    // TV Stand against North wall
    staticGroup.add(this.makeBox(2.2, 0.68, 0.68, 0x5c3a21, -3.2, 0.34, -5.25));

    // Bookshelf against West wall
    staticGroup.add(this.makeBox(0.6, 2.3, 2.0, 0x6b4226, -6.55, 1.15, -2.5));
    const bookCols = [0xef4444, 0x3b82f6, 0x22c55e, 0xf59e0b, 0xec4899];
    for (let s = 0; s < 4; s++) {
      for (let b = 0; b < 4; b++) {
        staticGroup.add(this.makeBox(0.32, 0.3, 0.36, bookCols[(s + b) % bookCols.length], -6.42, 0.42 + s * 0.5, -3.2 + b * 0.45));
      }
    }

    // Kitchen Counter + Sink (North-East)
    staticGroup.add(this.makeBox(3.4, 0.96, 0.92, 0xe2e8f0, 2.3, 0.48, -5.3));
    staticGroup.add(this.makeBox(3.5, 0.08, 1.0, 0x475569, 2.3, 1.0, -5.3));
    // Tall Fridge
    staticGroup.add(this.makeBox(1.18, 2.28, 1.05, 0xf8fafc, 5.25, 1.14, -5.15, 0.3, 0.2));
    staticGroup.add(this.makeBox(0.08, 0.5, 0.08, 0x94a3b8, 4.74, 1.55, -4.6));
    staticGroup.add(this.makeBox(0.08, 0.45, 0.08, 0x94a3b8, 4.74, 0.72, -4.6));

    // Dining Table (static sturdy table)
    staticGroup.add(this.makeBox(2.0, 0.1, 1.3, 0x7c4a26, 2.6, 0.84, 0.6));
    for (const [lx, lz] of [[-0.85, -0.52], [0.85, -0.52], [-0.85, 0.52], [0.85, 0.52]]) {
      staticGroup.add(this.makeBox(0.1, 0.82, 0.1, 0x5c361a, 2.6 + lx, 0.41, 0.6 + lz));
    }

    // Framed home wall art
    this.addWallBanner(
      staticGroup,
      2.2,
      1.1,
      [2.2, 2.55, -ROOM_HALF_D + 0.06],
      0,
      '#fef3c7',
      '#b45309',
      'HOME SWEET HOME',
      'WIPE YOUR BOOTS!',
      0x000000,
      0
    );

    // Punchable Glowing Footy TV sitting on top of TV stand!
    const tvGroup = new THREE.Group();
    tvGroup.add(this.makeBox(1.52, 0.94, 0.18, 0x1e293b, 0, 0.47, 0));
    const footyTex = createSignTexture(
      256,
      160,
      (ctx, w, h) => {
        ctx.fillStyle = '#15803d';
        ctx.fillRect(0, 0, w, h);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.ellipse(w / 2, h / 2, w * 0.42, h * 0.36, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#facc15';
        ctx.fillRect(10, 10, 100, 26);
        ctx.fillStyle = '#111827';
        ctx.font = 'bold 16px sans-serif';
        ctx.fillText('FOOTY LIVE', 16, 28);
      },
      this.resources
    );
    const tvMat = createSignMat(this.resources, footyTex, 0x22c55e, 0x4ade80, 0.68);
    const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.78), tvMat);
    tvScreen.position.set(0, 0.47, 0.1);
    tvGroup.add(tvScreen);
    const tvLight = new THREE.PointLight(0x86efac, 0.85, 7, 1.5);
    tvLight.position.set(0, 0.47, 0.5);
    tvGroup.add(tvLight);
    this.animatedGlows.push({
      kind: 'tv',
      mat: tvMat,
      light: tvLight,
      baseIntensity: 0.68,
      baseY: 0.47,
      pulseBoost: 0,
    });
    this.registerProp(dynamicGroup, 'house_tv', 'Footy TV', tvGroup, -3.2, 0.72, -5.2, 0.08);

    // Other punchable house props
    const coffeeTbl = new THREE.Group();
    coffeeTbl.add(this.makeBox(1.5, 0.09, 0.82, 0x7c4a26, 0, 0.44, 0));
    for (const [lx, lz] of [[-0.64, -0.32], [0.64, -0.32], [-0.64, 0.32], [0.64, 0.32]]) {
      coffeeTbl.add(this.makeBox(0.08, 0.42, 0.08, 0x5c361a, lx, 0.21, lz));
    }
    this.registerProp(dynamicGroup, 'house_coffee_table', 'Coffee Table', coffeeTbl, -3.2, 0, -1.25);
    this.registerProp(dynamicGroup, 'house_lamp', 'Floor Lamp', this.buildLampGroup(0xfef08a), -5.4, 0, 1.3);
    this.registerProp(dynamicGroup, 'house_chair_1', 'Dining Chair', this.buildChairGroup(0x6b3e1f, 0xd97706), 1.35, 0, 0.6);
    this.registerProp(dynamicGroup, 'house_chair_2', 'Dining Chair', this.buildChairGroup(0x6b3e1f, 0xd97706), 3.85, 0, 0.6);

    // Startled Homeowner NPC
    const homeowner = this.registerNpc(npcGroup, {
      id: 'npc_homeowner',
      name: pick(['Sharon', 'Greg', 'Dazza', 'Kylie', 'Bruce', 'Cheryl'], rng),
      x: 0.1,
      z: -1.9,
      yaw: 0,
      style: {
        shirtColor: pick([0xf472b6, 0x38bdf8, 0xa3e635, 0xfb923c, 0xc084fc], rng),
        pantsColor: pick([0x334155, 0x1e3a8a, 0x713f12], rng),
        skinColor: pick([0xf3c6a5, 0xe0ac69, 0xfad4c0], rng),
        hairColor: pick([0x451a03, 0xd97706, 0x9ca3af, 0x1f2937], rng),
        hatStyle: rng() > 0.6 ? 'beanie' : 'none',
        hatColor: 0xef4444,
      },
      greetQuotes: [
        'HEY!! WHO LET THE BIN MAN INSIDE?!',
        'EXCUSE ME?! THIS IS MY LIVING ROOM!!',
        'DID YOU JUST WALK STRAIGHT THROUGH MY FRONT DOOR?!',
      ],
      panicQuotes: [
        'GET OUT OF MY HOUSE!!',
        'I’M CALLING THE COUNCIL RIGHT NOW!!',
        'MY GOOD CARPET!!',
      ],
      koQuotes: ['Ugh... my footy match... missed the final siren...'],
      propAngryQuotes: [
        'HEY!! MY PLASMA TV!!',
        'THAT WAS FROM IKEA!! DO YOU KNOW HOW LONG THAT TOOK TO BUILD?!',
      ],
    });

    this.hideSpotPos = new THREE.Vector3(-3.2, 0, 1.85);

    this.stations.push(
      {
        id: 'house_fridge',
        localPos: new THREE.Vector3(4.55, 0, -3.75),
        prompt: '🧊 [E] Raid the Fridge — Free +25 HP & +40 Stamina (Angers Homeowner!)',
        cooldown: 5.5,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.healPlayer(25);
          ctx.refillStamina(40);
          ctx.adjustMenace(8);
          ctx.playSound('heal');
          ctx.playSound('gibberish');
          ctx.spawnPopup('+25 HP • +40 STAMINA', new THREE.Vector3(5.0, INTERIOR_FLOOR_Y + 2.0, -4.4), 'green');
          ctx.showToast('🧊 Raided leftover lasagna & Zooper Doopers! (+8 Menace)', 'menace');
          if (homeowner.state !== 'ko') {
            homeowner.state = 'panicking';
            homeowner.panicTimer = 4.5;
            this.setNpcBubble(homeowner, 'HEY!! THAT WAS MY SUNDAY ROAST!!', 'furious', 3.4);
          }
        },
      },
      {
        id: 'house_hide',
        localPos: this.hideSpotPos.clone(),
        prompt: '🫣 [E] Hide Behind Couch — Hold [C] to cool Menace fast!',
        cooldown: 4.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.adjustMenace(-15);
          ctx.playSound('bell');
          ctx.spawnPopup('-15 MENACE', new THREE.Vector3(-3.2, INTERIOR_FLOOR_Y + 1.6, 1.3), 'cyan');
          ctx.showToast('🫣 Lying low behind the couch! Hold [C] to cool Menace fast!', 'info');
        },
      }
    );
  }

  // =========================================================================
  // 3. PUB / BAR ROOM
  // =========================================================================
  private buildBarRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0x3b1d28,
      wainscotColor: 0x452617,
      trimColor: 0x854d0e,
      ceilingColor: 0x261712,
      beamColor: 0x5c361a,
      floorStyle: 'planks',
      floorColorA: 0x5a361d,
      floorColorB: 0x4c2d18,
    });

    // Neon Surfboard Bar Sign
    this.addWallBanner(
      staticGroup,
      5.0,
      1.25,
      [-1.4, 3.15, -ROOM_HALF_D + 0.06],
      0,
      '#1e1b4b',
      '#22d3ee',
      '🏄 THE RUSTY BIN TAVERN',
      'COLD ONES • PUB SCHNITTY • LIVE JUKEBOX',
      0x22d3ee,
      0.55
    );

    // Long Timber Bar Counter
    staticGroup.add(this.makeBox(5.2, 1.12, 1.05, 0x5c3317, -1.8, 0.56, -3.65));
    staticGroup.add(this.makeBox(5.4, 0.1, 1.24, 0x92400e, -1.8, 1.16, -3.65));
    // Brass beer tap tower
    staticGroup.add(this.makeCyl(0.08, 0.11, 0.55, 0xfacc15, -1.8, 1.48, -3.55, 8, 0.3, 0.8));
    staticGroup.add(this.makeBox(0.55, 0.12, 0.12, 0xfacc15, -1.8, 1.72, -3.55, 0.3, 0.8));
    // Backlit bottle shelf
    staticGroup.add(this.makeBox(4.4, 0.12, 0.38, 0x451a03, -1.8, 1.75, -5.7));
    const bottleCols = [0x22c55e, 0xf59e0b, 0xef4444, 0x38bdf8, 0xa855f7];
    for (let i = 0; i < 8; i++) {
      staticGroup.add(this.makeCyl(0.06, 0.07, 0.34, bottleCols[i % bottleCols.length], -3.6 + i * 0.5, 1.98, -5.7, 6));
    }

    // Pool Table (green felt)
    staticGroup.add(this.makeBox(2.8, 0.28, 1.65, 0x5c3317, 2.5, 0.86, 0.7));
    staticGroup.add(this.makeBox(2.5, 0.06, 1.38, 0x15803d, 2.5, 1.02, 0.7));
    for (const [lx, lz] of [[-1.15, -0.64], [1.15, -0.64], [-1.15, 0.64], [1.15, 0.64]]) {
      staticGroup.add(this.makeBox(0.18, 0.82, 0.18, 0x3f2210, 2.5 + lx, 0.41, 0.7 + lz));
    }

    // Glowing Retro Jukebox
    const jx = 5.35;
    const jz = -4.4;
    staticGroup.add(this.makeBox(1.25, 2.05, 0.95, 0x7c2d12, jx, 1.025, jz, 0.45, 0.2));
    const jukeMat = createFlatMat(this.resources, 0xf472b6, 0.3, 0.1, 0xec4899, 0.95);
    const jukeFace = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.35, 0.12), jukeMat);
    jukeFace.position.set(jx, 1.15, jz + 0.46);
    staticGroup.add(jukeFace);
    const jukeLight = new THREE.PointLight(0xf472b6, 1.8, 8, 1.5);
    jukeLight.position.set(jx, 1.5, jz + 0.9);
    this.roomRoot.add(jukeLight);
    const jukeGlow: AnimatedGlowTarget = {
      kind: 'jukebox',
      mat: jukeMat,
      light: jukeLight,
      baseIntensity: 0.95,
      baseY: 1.15,
      pulseBoost: 0,
    };
    this.animatedGlows.push(jukeGlow);

    // NPCs: Bartender + Bar Patron
    const bartender = this.registerNpc(npcGroup, {
      id: 'npc_bartender',
      name: 'Bartender Mick',
      x: -1.8,
      z: -4.75,
      yaw: 0,
      style: {
        shirtColor: 0xf8fafc,
        pantsColor: 0x1e293b,
        skinColor: 0xe8b490,
        hairColor: 0x3b2314,
        apronColor: 0x18181b,
      },
      greetQuotes: [
        'What can I pour ya, legend? Parmy & cold one is $20!',
        'Pull up a stool! Best schnitty on the coast!',
      ],
      panicQuotes: ['OI!! TAKE IT OUTSIDE!!', 'BARRED FOR LIFE, MATE!!'],
      koQuotes: ['Ugh... last drinks... called early...'],
      propAngryQuotes: ['HEY!! NOT THE BAR STOOLS!!', 'WHO’S PAYING FOR THAT CRATE?!'],
    });

    const patron = this.registerNpc(npcGroup, {
      id: 'npc_bar_patron',
      name: 'Pub Regular Davo',
      x: 4.5,
      z: 1.1,
      yaw: -Math.PI * 0.6,
      style: {
        shirtColor: 0x0ea5e9,
        pantsColor: 0x475569,
        skinColor: 0xf1c27d,
        hairColor: 0x92400e,
        hatStyle: 'cap',
        hatColor: 0x16a34a,
      },
      greetQuotes: ['Rack ’em up, mate! Give the jukebox a whack!'],
      panicQuotes: ['WHOA! EASY TIGER!!', 'I ONLY HAD TWO SCHOONERS!!'],
      koQuotes: ['Zzz... great night out...'],
      propAngryQuotes: ['OI! WATCH MY POOL SHOT!!'],
    });

    this.stations.push(
      {
        id: 'bar_counter',
        localPos: new THREE.Vector3(-1.8, 0, -2.35),
        prompt: '🍺 [E] Buy Pub Schnitty & Cold One ($20) — +75 HP & Full Stamina',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(20)) {
            ctx.showToast('Need $20 for the Pub Schnitty & Cold One!', 'info');
            this.setNpcBubble(bartender, 'Tab’s closed, mate — $20 cash!', 'annoyed', 2.8);
            return;
          }
          ctx.healPlayer(75);
          ctx.refillStamina(999);
          ctx.playSound('cash');
          ctx.playSound('heal');
          ctx.spawnPopup('+75 HP • FULL STAMINA', new THREE.Vector3(-1.8, INTERIOR_FLOOR_Y + 2.0, -3.0), 'green');
          ctx.showToast('🍺 Golden Pub Schnitty & frosty cold one! (+75 HP)', 'cash');
          if (bartender.state !== 'ko') {
            this.setNpcBubble(bartender, 'Cheers cobber! Extra gravy on the side!', 'cheer', 3.0);
          }
        },
      },
      {
        id: 'bar_jukebox',
        localPos: new THREE.Vector3(4.5, 0, -3.65),
        prompt: '🎵 [E] Smack Jukebox — Funky Riff!',
        cooldown: 2.2,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          jukeGlow.pulseBoost = 1.25;
          ctx.refillStamina(25);
          ctx.playSound('jukebox');
          ctx.spawnPopup('🎵 FUNKY RIFF! +25 STAMINA', new THREE.Vector3(5.2, INTERIOR_FLOOR_Y + 2.2, -4.2), 'cyan');
          ctx.showToast('🎵 Gave the Jukebox the Fonzie smack! Funky riff!', 'info');
          if (patron.state !== 'ko') {
            patron.waveTimer = 1.4;
            this.setNpcBubble(patron, 'YEEAAAH!! CRANK THAT CLASSIC!! 🎸', 'cheer', 3.0);
          }
        },
      }
    );

    // Punchable Props
    this.registerProp(dynamicGroup, 'bar_stool_1', 'Bar Stool', this.buildStoolGroup(0xb91c1c), -3.2, 0, -2.2);
    this.registerProp(dynamicGroup, 'bar_stool_2', 'Bar Stool', this.buildStoolGroup(0xb91c1c), -0.4, 0, -2.2);

    const crate = new THREE.Group();
    crate.add(this.makeBox(0.75, 0.56, 0.58, 0x92400e, 0, 0.28, 0));
    for (const bx of [-0.18, 0, 0.18]) {
      crate.add(this.makeCyl(0.06, 0.06, 0.34, 0x16a34a, bx, 0.62, 0, 6));
    }
    this.registerProp(dynamicGroup, 'bar_crate', 'Bottle Crate', crate, -5.3, 0, -1.8);

    const pubTbl = new THREE.Group();
    pubTbl.add(this.makeCyl(0.55, 0.55, 0.08, 0x7c2d12, 0, 0.96, 0, 8));
    pubTbl.add(this.makeCyl(0.09, 0.14, 0.94, 0x292524, 0, 0.47, 0, 6));
    this.registerProp(dynamicGroup, 'bar_table', 'Pub Table', pubTbl, -4.6, 0, 1.3);
  }

  // =========================================================================
  // 4. CAFE ROOM
  // =========================================================================
  private buildCafeRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0xfff7ed,
      wainscotColor: 0xc26d47,
      trimColor: 0x7c2d12,
      ceilingColor: 0xfef3c7,
      beamColor: 0x92400e,
      floorStyle: 'checker',
      floorColorA: 0xfafaf9,
      floorColorB: 0x292524,
    });

    this.addWallBanner(
      staticGroup,
      4.6,
      1.3,
      [-0.6, 3.05, -ROOM_HALF_D + 0.06],
      0,
      '#1c1917',
      '#f59e0b',
      '☕ BAYSIDE ESPRESSO BAR',
      'DOUBLE FLAT WHITE $12 • FRESH PASTRIES',
      0x000000,
      0
    );

    // Espresso Bar Counter
    staticGroup.add(this.makeBox(4.8, 1.04, 1.05, 0x92400e, -0.8, 0.52, -3.65));
    staticGroup.add(this.makeBox(4.95, 0.1, 1.18, 0xfef3c7, -0.8, 1.08, -3.65));
    // Chrome Espresso Machine
    staticGroup.add(this.makeBox(0.95, 0.62, 0.56, 0xcbd5e1, -2.0, 1.44, -3.65, 0.25, 0.85));
    staticGroup.add(this.makeBox(0.82, 0.14, 0.4, 0x1e293b, -2.0, 1.78, -3.65, 0.4, 0.5));
    // Pastry Glass Case
    staticGroup.add(this.makeBox(1.35, 0.68, 0.72, 0xe0f2fe, 0.4, 1.46, -3.58, 0.15, 0.1, 0xfef08a, 0.25));
    for (let i = 0; i < 4; i++) {
      staticGroup.add(this.makeCyl(0.11, 0.13, 0.1, 0xd97706, -0.05 + i * 0.3, 1.24, -3.55, 6));
    }

    // Potted Palms in back corners
    const palmL = this.buildPottedPlantGroup(0xd97706);
    palmL.position.set(-5.6, 0, -4.7);
    const palmR = this.buildPottedPlantGroup(0xd97706);
    palmR.position.set(5.6, 0, -4.7);
    staticGroup.add(palmL, palmR);

    // Barista NPC
    const barista = this.registerNpc(npcGroup, {
      id: 'npc_barista',
      name: 'Barista Chloe',
      x: -0.8,
      z: -4.75,
      yaw: 0,
      style: {
        shirtColor: 0xfef3c7,
        pantsColor: 0x292524,
        skinColor: 0xf3c6a5,
        hairColor: 0x78350f,
        apronColor: 0x14532d,
        hatStyle: 'beanie',
        hatColor: 0x9a3412,
      },
      greetQuotes: [
        'Heya! Double Flat White ready in two ticks!',
        'Freshly roasted single-origin beans today!',
      ],
      panicQuotes: ['WHOA!! NOT THE ESPRESSO MACHINE!!', 'DECAF! YOU NEED DECAF!!'],
      koQuotes: ['Ugh... spilled the oat milk...'],
      propAngryQuotes: ['HEY!! MY BISTRO TABLES!!', 'NOT THE CHALKBOARD A-FRAME!!'],
    });

    this.stations.push({
      id: 'cafe_counter',
      localPos: new THREE.Vector3(-0.8, 0, -2.3),
      prompt: '☕ [E] Buy Double Flat White ($12) — +40 HP & Full Stamina',
      cooldown: 1.0,
      cooldownTimer: 0,
      onInteract: (ctx) => {
        if (!ctx.spendCash(12)) {
          ctx.showToast('Need $12 for a Double Flat White!', 'info');
          this.setNpcBubble(barista, 'Sorry mate, $12 for the double shot!', 'annoyed', 2.8);
          return;
        }
        ctx.healPlayer(40);
        ctx.refillStamina(999);
        ctx.playSound('cash');
        ctx.playSound('heal');
        ctx.spawnPopup('+40 HP • FULL STAMINA', new THREE.Vector3(-0.8, INTERIOR_FLOOR_Y + 1.9, -3.0), 'green');
        ctx.showToast('☕ Velvety Double Flat White! (+40 HP & Full Stamina)', 'cash');
        if (barista.state !== 'ko') {
          this.setNpcBubble(barista, 'Silky microfoam! Even drew a little wheelie bin on top!', 'cheer', 3.0);
        }
      },
    });

    // Punchable Props
    const makeBistroTable = (): THREE.Group => {
      const g = new THREE.Group();
      g.add(this.makeCyl(0.56, 0.56, 0.07, 0xfafaf9, 0, 0.78, 0, 10));
      g.add(this.makeCyl(0.06, 0.08, 0.74, 0x292524, 0, 0.37, 0, 6));
      g.add(this.makeCyl(0.28, 0.3, 0.04, 0x292524, 0, 0.02, 0, 8));
      return g;
    };
    this.registerProp(dynamicGroup, 'cafe_table_1', 'Bistro Table', makeBistroTable(), -4.1, 0, 0.9);
    this.registerProp(dynamicGroup, 'cafe_table_2', 'Bistro Table', makeBistroTable(), 3.8, 0, 0.6);
    this.registerProp(dynamicGroup, 'cafe_chair_1', 'Cafe Chair', this.buildChairGroup(0x78350f, 0xd97706), 2.5, 0, 0.6);

    const aFrame = new THREE.Group();
    const boardF = this.makeBox(0.75, 1.05, 0.06, 0x1c1917, 0, 0.54, 0.14);
    boardF.rotation.x = -0.18;
    const boardB = this.makeBox(0.75, 1.05, 0.06, 0x1c1917, 0, 0.54, -0.14);
    boardB.rotation.x = 0.18;
    aFrame.add(boardF, boardB);
    this.registerProp(dynamicGroup, 'cafe_aframe', 'Menu A-Frame', aFrame, 4.8, 0, 2.5);
  }

  // =========================================================================
  // 5. GYM ROOM (with Dynamic Swinging Heavy Punching Bag!)
  // =========================================================================
  private buildGymRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0x334155,
      wainscotColor: 0x1e293b,
      trimColor: 0xfacc15,
      ceilingColor: 0x1e293b,
      beamColor: 0x475569,
      floorStyle: 'rubber',
      floorColorA: 0x262a33,
      floorColorB: 0xfacc15,
    });

    this.addWallBanner(
      staticGroup,
      5.0,
      1.2,
      [0.4, 3.25, -ROOM_HALF_D + 0.06],
      0,
      '#111827',
      '#facc15',
      '💪 IRON BIN GYM',
      'NO PAIN • NO GAINS • PUNCH THE HEAVY BAG!',
      0xf59e0b,
      0.28
    );

    // Protein Shake Bar Counter (North-West)
    staticGroup.add(this.makeBox(3.0, 1.04, 0.95, 0x1e293b, -4.1, 0.52, -4.2));
    staticGroup.add(this.makeBox(3.15, 0.1, 1.08, 0xfacc15, -4.1, 1.08, -4.2));
    staticGroup.add(this.makeCyl(0.14, 0.14, 0.42, 0x38bdf8, -4.6, 1.34, -4.2, 8));
    staticGroup.add(this.makeCyl(0.16, 0.16, 0.36, 0xef4444, -3.5, 1.3, -4.2, 8));

    // Squat Rack (North-East)
    const srX = 4.4;
    const srZ = -4.0;
    for (const dx of [-0.95, 0.95]) {
      for (const dz of [-0.65, 0.65]) {
        staticGroup.add(this.makeBox(0.12, 2.4, 0.12, 0xef4444, srX + dx, 1.2, srZ + dz, 0.45, 0.5));
      }
      staticGroup.add(this.makeBox(0.12, 0.12, 1.4, 0xef4444, srX + dx, 2.38, srZ, 0.45, 0.5));
    }
    // Barbell across rack
    const bar = this.makeCyl(0.035, 0.035, 2.6, 0xcbd5e1, srX, 1.42, srZ + 0.55, 8, 0.25, 0.85);
    bar.rotation.z = Math.PI * 0.5;
    staticGroup.add(bar);
    for (const side of [-1.05, 1.05]) {
      const plate = this.makeCyl(0.32, 0.32, 0.1, 0x111827, srX + side, 1.42, srZ + 0.55, 10, 0.6, 0.4);
      plate.rotation.z = Math.PI * 0.5;
      staticGroup.add(plate);
    }

    // 2 Treadmills along West wall
    for (const tz of [-0.6, 1.9]) {
      staticGroup.add(this.makeBox(1.85, 0.22, 0.92, 0x1e293b, -5.4, 0.11, tz));
      staticGroup.add(this.makeBox(0.18, 1.25, 0.88, 0x475569, -6.22, 0.72, tz));
      staticGroup.add(this.makeBox(0.42, 0.26, 0.74, 0x38bdf8, -6.08, 1.32, tz, 0.3, 0.1, 0x0ea5e9, 0.45));
    }

    // Dynamic Swinging Heavy Hanging Punching Bag (center of gym!)
    const bagPivot = new THREE.Group();
    bagPivot.position.set(0.4, ROOM_HEIGHT - 0.15, -0.6);
    bagPivot.add(this.makeCyl(0.035, 0.035, 1.35, 0x94a3b8, 0, -0.68, 0, 6, 0.3, 0.8));
    bagPivot.add(this.makeCyl(0.32, 0.32, 1.55, 0xdc2626, 0, -2.05, 0, 10, 0.65, 0.08));
    bagPivot.add(this.makeCyl(0.33, 0.33, 0.2, 0xfacc15, 0, -1.55, 0, 10, 0.6, 0.08));
    dynamicGroup.add(bagPivot);
    this.props.push({
      id: 'gym_punching_bag',
      label: 'Heavy Bag',
      kind: 'punching_bag',
      group: bagPivot,
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
      restOffsetY: ROOM_HEIGHT - 0.15,
      radius: 0.45,
      settled: false,
      swingX: 0,
      swingZ: 0,
      swingVelX: 0,
      swingVelZ: 0,
      bagHitCooldown: 0,
    });

    // Gym Bro NPC
    const gymBro = this.registerNpc(npcGroup, {
      id: 'npc_gym_bro',
      name: 'Gym Bro Chad',
      x: 2.5,
      z: -2.8,
      yaw: -0.35,
      style: {
        shirtColor: 0x22c55e,
        pantsColor: 0x1e293b,
        skinColor: 0xe6ad80,
        hairColor: 0xfacc15,
        hatStyle: 'headband',
        hatColor: 0xef4444,
      },
      greetQuotes: [
        'YOOO BRO!! HIT THAT HEAVY BAG FOR MAX GAINS!!',
        'LIGHTWEIGHT BABY!! GRAB A SHAKE AT THE BAR!!',
      ],
      panicQuotes: ['WHOA BRO! WRONG BAG!!', 'NOT THE ABS, BRO!!'],
      koQuotes: ['Ugh... skip... leg day... never...'],
      propAngryQuotes: ['BRO!! RE-RACK YOUR WEIGHTS!!'],
    });

    this.stations.push({
      id: 'gym_shake_bar',
      localPos: new THREE.Vector3(-4.1, 0, -2.8),
      prompt: '🥤 [E] Buy Protein Shake ($15) — +50 HP & Full Stamina',
      cooldown: 1.0,
      cooldownTimer: 0,
      onInteract: (ctx) => {
        if (!ctx.spendCash(15)) {
          ctx.showToast('Need $15 for a Mega Protein Shake!', 'info');
          this.setNpcBubble(gymBro, 'Need $15 for the whey gains, bro!', 'annoyed', 2.8);
          return;
        }
        ctx.healPlayer(50);
        ctx.refillStamina(999);
        ctx.playSound('cash');
        ctx.playSound('heal');
        ctx.spawnPopup('+50 HP • FULL STAMINA', new THREE.Vector3(-4.1, INTERIOR_FLOOR_Y + 2.0, -3.5), 'green');
        ctx.showToast('🥤 Double-Scoop Protein Shake! (+50 HP & Full Stamina)', 'cash');
        if (gymBro.state !== 'ko') {
          gymBro.waveTimer = 1.4;
          this.setNpcBubble(gymBro, 'PURE GAINS, BROTHER!! LIGHTWEIGHT!! 💪', 'cheer', 3.0);
        }
      },
    });

    // Punchable Props
    const bench = new THREE.Group();
    bench.add(this.makeBox(1.45, 0.14, 0.48, 0x111827, 0, 0.48, 0));
    bench.add(this.makeBox(0.14, 0.45, 0.42, 0x475569, -0.52, 0.225, 0));
    bench.add(this.makeBox(0.14, 0.45, 0.42, 0x475569, 0.52, 0.225, 0));
    this.registerProp(dynamicGroup, 'gym_bench', 'Weight Bench', bench, 4.4, 0, 0.9);

    const dbRack = new THREE.Group();
    dbRack.add(this.makeBox(1.1, 0.72, 0.44, 0x334155, 0, 0.36, 0));
    for (const dx of [-0.34, 0, 0.34]) {
      dbRack.add(this.makeBox(0.16, 0.16, 0.34, 0x0f172a, dx, 0.8, 0));
    }
    this.registerProp(dynamicGroup, 'gym_dumbbells', 'Dumbbells', dbRack, 2.3, 0, 1.9);

    const kb = new THREE.Group();
    kb.add(this.makeCyl(0.22, 0.24, 0.34, 0x0f172a, 0, 0.17, 0, 8));
    kb.add(this.makeBox(0.28, 0.16, 0.08, 0xfacc15, 0, 0.4, 0));
    this.registerProp(dynamicGroup, 'gym_kettlebell', 'Kettlebell', kb, -2.3, 0, 1.6);
  }

  // =========================================================================
  // 6. GRAND HOTEL LOBBY
  // =========================================================================
  private buildHotelRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0xfef9ec,
      wainscotColor: 0x6b2c1a,
      trimColor: 0xd4a017,
      ceilingColor: 0xfef3c7,
      beamColor: 0x78350f,
      floorStyle: 'carpet',
      floorColorA: 0x8b1e2b,
      floorColorB: 0xd4a017,
      carpetBorderColor: 0xd4a017,
    });

    this.addWallBanner(
      staticGroup,
      4.8,
      1.15,
      [0, 3.15, -ROOM_HALF_D + 0.06],
      0,
      '#450a0a',
      '#eab308',
      '★ GRAND BAYSIDE HOTEL ★',
      'RECEPTION • RING BELL FOR SERVICE',
      0xd97706,
      0.2
    );

    // Grand Reception Desk
    staticGroup.add(this.makeBox(4.8, 1.12, 1.05, 0x5c2314, 0, 0.56, -3.65));
    staticGroup.add(this.makeBox(5.0, 0.12, 1.24, 0xeab308, 0, 1.16, -3.65, 0.35, 0.65));

    // Golden Service Bell on Desk
    const bellMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.1, 0.18, 0.16, 10),
      createFlatMat(this.resources, 0xfde047, 0.2, 0.88, 0xf59e0b, 0.35)
    );
    bellMesh.position.set(0, 1.3, -3.3);
    staticGroup.add(bellMesh);
    const bellGlow: AnimatedGlowTarget = {
      kind: 'bell',
      mesh: bellMesh,
      baseIntensity: 0.35,
      baseY: 1.3,
      pulseBoost: 0,
    };
    this.animatedGlows.push(bellGlow);

    // Hanging Chandelier
    staticGroup.add(this.makeCyl(0.05, 0.05, 0.9, 0xd4a017, 0, ROOM_HEIGHT - 0.45, -0.4, 6, 0.3, 0.8));
    staticGroup.add(this.makeCyl(0.95, 0.72, 0.24, 0xeab308, 0, ROOM_HEIGHT - 0.95, -0.4, 10, 0.25, 0.8));
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI * 2) / 6;
      staticGroup.add(
        this.makeCyl(0.07, 0.07, 0.22, 0xfffbeb, Math.cos(a) * 0.78, ROOM_HEIGHT - 0.78, -0.4 + Math.sin(a) * 0.78, 6, 0.2, 0.0, 0xfde68a, 0.85)
      );
    }

    // Velvet Lounge Sofas (West & East)
    for (const sx of [-4.9, 4.9]) {
      const facingSign = sx < 0 ? 1 : -1;
      staticGroup.add(this.makeBox(1.05, 0.46, 2.8, 0x7f1d1d, sx, 0.26, 0.6));
      staticGroup.add(this.makeBox(0.24, 0.58, 2.8, 0x7f1d1d, sx - facingSign * 0.42, 0.72, 0.6));
      staticGroup.add(this.makeBox(1.08, 0.64, 0.26, 0x7f1d1d, sx, 0.42, -0.78));
      staticGroup.add(this.makeBox(1.08, 0.64, 0.26, 0x7f1d1d, sx, 0.42, 1.98));
    }

    // Hotel Receptionist NPC
    const receptionist = this.registerNpc(npcGroup, {
      id: 'npc_hotel_receptionist',
      name: 'Concierge Jeeves',
      x: 0,
      z: -4.75,
      yaw: 0,
      style: {
        shirtColor: 0x7f1d1d,
        pantsColor: 0x1c1917,
        skinColor: 0xf5d0b5,
        hairColor: 0x6b7280,
        hatStyle: 'bowtie',
        hatColor: 0xeab308,
      },
      greetQuotes: [
        'Welcome to the Grand Bayside! Do mind the velvet!',
        'Good day, sir! Checking in your... bin truck?',
      ],
      panicQuotes: ['SECURITY!! RIFF-RAFF IN THE LOBBY!!', 'MY MONOCLE!!'],
      koQuotes: ['Ugh... zero stars... on TripAdvisor...'],
      propAngryQuotes: ['SIR!! THAT LUGGAGE BELONGS TO THE MAYOR!!', 'NOT THE LOBBY PALMS!!'],
    });

    this.stations.push(
      {
        id: 'hotel_bell',
        localPos: new THREE.Vector3(0, 0, -2.35),
        prompt: '🔔 [E] Ring Reception Bell',
        cooldown: 0.9,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          this.hotelBellRings++;
          bellGlow.pulseBoost = 1.0;
          ctx.playSound('bell');
          ctx.spawnPopup('🔔 DING!', new THREE.Vector3(0, INTERIOR_FLOOR_Y + 1.85, -3.2), 'gold');
          const lines = [
            'DING! How may I assist you today, sir?',
            'Sir, I am standing directly in front of you...',
            'PLEASE STOP RINGING THE SERVICE BELL!!',
            'I AM CONFISCATING THIS BELL, MR. BIN MAN!!',
          ];
          if (receptionist.state !== 'ko') {
            const line = lines[Math.min(this.hotelBellRings - 1, lines.length - 1)];
            this.setNpcBubble(receptionist, line, this.hotelBellRings >= 3 ? 'furious' : 'cheer', 2.8);
          }
        },
      },
      {
        id: 'hotel_sofa',
        localPos: new THREE.Vector3(-3.7, 0, 0.6),
        prompt: '🛋️ [E] Quick Power Nap — Free +35 HP',
        cooldown: 5.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.healPlayer(35);
          ctx.refillStamina(40);
          ctx.playSound('heal');
          ctx.spawnPopup('💤 +35 HP', new THREE.Vector3(-4.5, INTERIOR_FLOOR_Y + 1.6, 0.6), 'green');
          ctx.showToast('🛋️ Luxurious 10-second velvet power nap! (+35 HP)', 'info');
          if (receptionist.state !== 'ko') {
            this.setNpcBubble(receptionist, 'Sir, please keep your muddy boots off the velvet!', 'annoyed', 3.0);
          }
        },
      }
    );

    // Punchable Props
    const trolley = new THREE.Group();
    trolley.add(this.makeBox(1.15, 0.12, 0.72, 0xd4a017, 0, 0.16, 0, 0.3, 0.8));
    trolley.add(this.makeCyl(0.035, 0.035, 1.55, 0xeab308, -0.5, 0.92, 0, 6, 0.3, 0.8));
    trolley.add(this.makeCyl(0.035, 0.035, 1.55, 0xeab308, 0.5, 0.92, 0, 6, 0.3, 0.8));
    trolley.add(this.makeBox(1.06, 0.08, 0.08, 0xeab308, 0, 1.68, 0, 0.3, 0.8));
    trolley.add(this.makeBox(0.54, 0.44, 0.38, 0x7c2d12, -0.18, 0.44, 0));
    trolley.add(this.makeBox(0.42, 0.34, 0.32, 0x1d4ed8, 0.24, 0.39, 0.04));
    this.registerProp(dynamicGroup, 'hotel_trolley', 'Luggage Trolley', trolley, 4.1, 0, -1.9);
    this.registerProp(dynamicGroup, 'hotel_palm_1', 'Lobby Palm', this.buildPottedPlantGroup(0xd4a017), -5.2, 0, -4.3);
    this.registerProp(dynamicGroup, 'hotel_palm_2', 'Lobby Palm', this.buildPottedPlantGroup(0xd4a017), 5.2, 0, -4.3);
    this.registerProp(dynamicGroup, 'hotel_lamp', 'Velvet Lamp', this.buildLampGroup(0xfde68a), -5.2, 0, 2.5);
  }

  // =========================================================================
  // 7. POLICE PRECINCT LOBBY
  // =========================================================================
  private buildPoliceLobbyRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0xeff6ff,
      wainscotColor: 0x1e3a8a,
      trimColor: 0xfacc15,
      ceilingColor: 0xe2e8f0,
      beamColor: 0x64748b,
      floorStyle: 'checker',
      floorColorA: 0xdbeafe,
      floorColorB: 0x93c5fd,
    });

    this.addWallBanner(
      staticGroup,
      4.6,
      1.15,
      [-0.4, 3.2, -ROOM_HALF_D + 0.06],
      0,
      '#172554',
      '#facc15',
      '🛡️ SUBURB POLICE PRECINCT',
      'SERVE • PROTECT • GUARD THE DONUTS',
      0x3b82f6,
      0.22
    );

    // "WANTED: BIN BANDIT" Poster on East wall
    this.addWallBanner(
      staticGroup,
      2.3,
      1.65,
      [ROOM_HALF_W - 0.06, 2.25, -1.4],
      -Math.PI * 0.5,
      '#fef3c7',
      '#dc2626',
      'WANTED: BIN BANDIT',
      'EXTREMELY MENACING • REWARD $1,000',
      0x000000,
      0
    );

    // Locked Holding-Cells Hallway Door on West wall
    staticGroup.add(this.makeBox(0.14, 2.75, 2.1, 0x334155, -ROOM_HALF_W + 0.08, 1.375, -2.2));
    for (let i = 0; i < 6; i++) {
      staticGroup.add(this.makeCyl(0.035, 0.035, 2.45, 0x94a3b8, -ROOM_HALF_W + 0.16, 1.35, -3.0 + i * 0.32, 6, 0.4, 0.7));
    }
    staticGroup.add(this.makeBox(0.12, 0.28, 0.28, 0xef4444, -ROOM_HALF_W + 0.18, 1.5, -1.0, 0.3, 0.1, 0xef4444, 0.85));

    // Precinct Front Counter
    staticGroup.add(this.makeBox(5.0, 1.12, 1.05, 0x1e3a8a, -0.5, 0.56, -3.65));
    staticGroup.add(this.makeBox(5.2, 0.1, 1.2, 0xcbd5e1, -0.5, 1.16, -3.65));
    // Computer terminal
    staticGroup.add(this.makeBox(0.68, 0.48, 0.12, 0x0f172a, -1.7, 1.5, -3.6));
    // Open Pink Glazed Donut Box on right side of counter!
    staticGroup.add(this.makeBox(0.68, 0.12, 0.52, 0xf9a8d4, 1.0, 1.27, -3.45));
    for (const [dx, dz, col] of [
      [-0.16, -0.1, 0xf472b6],
      [0.14, -0.1, 0x78350f],
      [-0.14, 0.12, 0xfef08a],
      [0.16, 0.12, 0xf472b6],
    ] as const) {
      staticGroup.add(this.makeCyl(0.095, 0.095, 0.07, col, 1.0 + dx, 1.35, -3.45 + dz, 8));
    }

    // Desk Sergeant NPC
    const sergeant = this.registerNpc(npcGroup, {
      id: 'npc_desk_sergeant',
      name: 'Desk Sergeant Bruce',
      x: -0.5,
      z: -4.75,
      yaw: 0,
      style: {
        shirtColor: 0x1e3a8a,
        pantsColor: 0x0f172a,
        skinColor: 0xf1c29b,
        hairColor: 0x475569,
        hatStyle: 'police_cap',
      },
      greetQuotes: [
        "Walked straight into the cop shop, eh? Brave move, bin boy!",
        'Hands off my glazed donuts! $80 clears your paperwork...',
      ],
      panicQuotes: ['ASSAULTING AN OFFICER!! BACKUP!!', 'YOU’RE GOING BACK IN THE SLAMMER!!'],
      koQuotes: ['Ugh... radio... dispatch... bin man got me...'],
      propAngryQuotes: ['HEY!! THAT’S GOVERNMENT PROPERTY!!', 'NOT THE FILING CABINET!!'],
    });

    this.stations.push(
      {
        id: 'police_donuts',
        localPos: new THREE.Vector3(1.1, 0, -2.35),
        prompt: "🍩 [E] Pinch Sergeant's Donut — +30 HP & +15 Menace!",
        cooldown: 3.5,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.healPlayer(30);
          ctx.refillStamina(30);
          ctx.adjustMenace(15);
          ctx.playSound('heal');
          ctx.playSound('gibberish');
          ctx.spawnPopup('🍩 +30 HP • +15 MENACE', new THREE.Vector3(1.0, INTERIOR_FLOOR_Y + 1.9, -3.2), 'red');
          ctx.showToast("🍩 Pinched Sergeant Bruce's glazed donut! (+15 Menace)", 'menace');
          if (sergeant.state !== 'ko') {
            sergeant.state = 'panicking';
            sergeant.panicTimer = 4.0;
            this.setNpcBubble(sergeant, 'OI!! HANDS OFF MY GLAZED RING, BIN BOY!!', 'police', 3.4);
          }
        },
      },
      {
        id: 'police_bribe',
        localPos: new THREE.Vector3(-1.6, 0, -2.35),
        prompt: '💼 [E] Bribe Desk Sergeant ($80) — Clear All Menace & Police!',
        cooldown: 1.5,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(80)) {
            ctx.showToast('Need $80 to clear your record!', 'info');
            this.setNpcBubble(sergeant, 'Come back with $80 for the Benevolent Fund, sunshine!', 'police', 3.0);
            return;
          }
          ctx.clearPoliceAndMenace();
          ctx.playSound('cash');
          ctx.playSound('bell');
          ctx.spawnPopup('RECORD WIPED CLEAN!', new THREE.Vector3(-1.6, INTERIOR_FLOOR_Y + 2.0, -3.2), 'cyan');
          ctx.showToast('💼 Desk Sergeant "misplaced" your file! All Menace & Police cleared!', 'cash');
          if (sergeant.state !== 'ko') {
            this.setNpcBubble(sergeant, 'What bin rampage? Never heard of it, mate! 😉', 'cheer', 3.4);
          }
        },
      }
    );

    // Punchable Props
    this.registerProp(dynamicGroup, 'police_chair_1', 'Waiting Chair', this.buildChairGroup(0x334155, 0x1d4ed8), 4.2, 0, 0.4);
    this.registerProp(dynamicGroup, 'police_chair_2', 'Waiting Chair', this.buildChairGroup(0x334155, 0x1d4ed8), 4.2, 0, 2.0);

    const cabinet = new THREE.Group();
    cabinet.add(this.makeBox(0.74, 1.48, 0.68, 0x64748b, 0, 0.74, 0, 0.45, 0.5));
    for (const dy of [0.3, 0.74, 1.18]) {
      cabinet.add(this.makeBox(0.58, 0.34, 0.06, 0x94a3b8, 0, dy, 0.35));
    }
    this.registerProp(dynamicGroup, 'police_cabinet', 'Filing Cabinet', cabinet, -5.2, 0, 0.7);
    this.registerProp(dynamicGroup, 'police_plant', 'Precinct Plant', this.buildPottedPlantGroup(0x334155), 5.2, 0, -3.8);
  }

  // =========================================================================
  // 8. ALPINE CHALET ROOM
  // =========================================================================
  private buildChaletRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0x8b5a2b,
      wainscotColor: 0x6b4220,
      trimColor: 0x4a2c14,
      ceilingColor: 0x5c361a,
      beamColor: 0x3f2310,
      floorStyle: 'planks',
      floorColorA: 0xa67442,
      floorColorB: 0x966537,
    });

    this.addWallBanner(
      staticGroup,
      4.2,
      1.1,
      [-2.2, 3.15, -ROOM_HALF_D + 0.06],
      0,
      '#451a03',
      '#fde68a',
      '☕ ALPINE COCOA CHALET',
      'LOADED HOT CHOCOLATE • CRACKLING FIRE',
      0x000000,
      0
    );

    // Hot Choc Counter
    staticGroup.add(this.makeBox(3.8, 1.04, 1.0, 0x5c3317, -2.4, 0.52, -3.65));
    staticGroup.add(this.makeBox(3.96, 0.1, 1.16, 0xd6b082, -2.4, 1.08, -3.65));
    staticGroup.add(this.makeCyl(0.22, 0.26, 0.42, 0xd97706, -3.2, 1.32, -3.65, 8, 0.3, 0.7));

    // Crackling Stone Fireplace (North-East)
    const fx = 3.6;
    const fz = -5.25;
    staticGroup.add(this.makeBox(2.5, 2.2, 1.15, 0x64748b, fx, 1.1, fz));
    staticGroup.add(this.makeBox(1.5, 2.2, 0.9, 0x475569, fx, 3.3, fz - 0.1));
    staticGroup.add(this.makeBox(1.3, 1.05, 0.55, 0x111827, fx, 0.58, fz + 0.38));
    // Animated Flame Mesh + Flickering Warm PointLight
    const flameGroup = new THREE.Group();
    flameGroup.position.set(fx, 0.42, fz + 0.46);
    flameGroup.add(
      new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 0.76, 6),
        createFlatMat(this.resources, 0xf97316, 0.3, 0, 0xff6b00, 1.2)
      )
    );
    const innerFlame = new THREE.Mesh(
      new THREE.ConeGeometry(0.18, 0.5, 5),
      createFlatMat(this.resources, 0xfef08a, 0.2, 0, 0xfacc15, 1.4)
    );
    innerFlame.position.y = -0.06;
    flameGroup.add(innerFlame);
    this.roomRoot.add(flameGroup);

    const fireLight = new THREE.PointLight(0xff8c32, 4.5, 11, 1.4);
    fireLight.position.set(fx, 1.1, fz + 1.1);
    this.roomRoot.add(fireLight);
    this.animatedGlows.push({
      kind: 'fire',
      light: fireLight,
      mesh: flameGroup,
      baseIntensity: 4.5,
      baseY: 0.42,
      pulseBoost: 0,
    });

    // Mounted Crossed Skis on West Wall
    const ski1 = this.makeBox(0.1, 2.1, 0.18, 0xef4444, -ROOM_HALF_W + 0.12, 2.35, -1.2);
    ski1.rotation.x = 0.45;
    const ski2 = this.makeBox(0.1, 2.1, 0.18, 0x3b82f6, -ROOM_HALF_W + 0.14, 2.35, -1.2);
    ski2.rotation.x = -0.45;
    staticGroup.add(ski1, ski2);

    // Frosted Alpine Window on East Wall
    staticGroup.add(
      this.makeBox(0.08, 1.6, 2.2, 0xbae6fd, ROOM_HALF_W - 0.06, 2.2, 0.4, 0.2, 0.1, 0x7dd3fc, 0.55)
    );

    // Wooden bench near hearth
    staticGroup.add(this.makeBox(2.2, 0.12, 0.62, 0x7c4a26, 3.6, 0.48, -1.6));
    staticGroup.add(this.makeBox(0.16, 0.46, 0.54, 0x5c3317, 2.7, 0.23, -1.6));
    staticGroup.add(this.makeBox(0.16, 0.46, 0.54, 0x5c3317, 4.5, 0.23, -1.6));

    // Chalet Host NPC
    const host = this.registerNpc(npcGroup, {
      id: 'npc_chalet_host',
      name: 'Chalet Host Heidi',
      x: -2.4,
      z: -4.75,
      yaw: 0,
      style: {
        shirtColor: 0xdc2626,
        pantsColor: 0x1e293b,
        skinColor: 0xfad4c0,
        hairColor: 0xd97706,
        hatStyle: 'beanie',
        hatColor: 0xfef08a,
      },
      greetQuotes: [
        'Come in from the blizzard! Hot cocoa with extra marshmallows!',
        'Warm up by the stone fireplace, mate!',
      ],
      panicQuotes: ['WHOA!! COOL DOWN, SNOWMAN!!', 'NOT IN MY COZY CHALET!!'],
      koQuotes: ['Ugh... marshmallows... everywhere...'],
      propAngryQuotes: ['HEY!! WATCH THE SKI RACK!!', 'MY COCOA CRATES!!'],
    });

    this.stations.push(
      {
        id: 'chalet_cocoa',
        localPos: new THREE.Vector3(-2.4, 0, -2.3),
        prompt: '☕ [E] Buy Loaded Hot Chocolate ($12) — +40 HP & Full Stamina',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(12)) {
            ctx.showToast('Need $12 for Loaded Hot Chocolate!', 'info');
            this.setNpcBubble(host, 'Just $12 for the triple marshmallow mug!', 'annoyed', 2.8);
            return;
          }
          ctx.healPlayer(40);
          ctx.refillStamina(999);
          ctx.playSound('cash');
          ctx.playSound('heal');
          ctx.spawnPopup('+40 HP • FULL STAMINA', new THREE.Vector3(-2.4, INTERIOR_FLOOR_Y + 1.9, -3.0), 'green');
          ctx.showToast('☕ Loaded Alpine Hot Chocolate! (+40 HP & Full Stamina)', 'cash');
          if (host.state !== 'ko') {
            this.setNpcBubble(host, 'Extra whipped cream for the hardest-working binbie!', 'cheer', 3.0);
          }
        },
      },
      {
        id: 'chalet_fire',
        localPos: new THREE.Vector3(3.6, 0, -3.5),
        prompt: '🔥 [E] Warm Up by Fireplace — Free +30 HP',
        cooldown: 5.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.healPlayer(30);
          ctx.refillStamina(35);
          ctx.playSound('heal');
          ctx.spawnPopup('🔥 +30 HP', new THREE.Vector3(3.6, INTERIOR_FLOOR_Y + 1.7, -4.3), 'gold');
          ctx.showToast('🔥 Toasty warm by the stone fireplace! (+30 HP)', 'info');
          if (host.state !== 'ko') {
            this.setNpcBubble(host, 'Nothing beats a crackling alpine fire!', 'cheer', 2.8);
          }
        },
      }
    );

    // Punchable Props
    this.registerProp(dynamicGroup, 'chalet_stool_1', 'Chalet Stool', this.buildStoolGroup(0x92400e), -3.5, 0, -2.1);
    this.registerProp(dynamicGroup, 'chalet_stool_2', 'Chalet Stool', this.buildStoolGroup(0x92400e), -1.3, 0, -2.1);

    const cocoaCrate = new THREE.Group();
    cocoaCrate.add(this.makeBox(0.76, 0.58, 0.62, 0x78350f, 0, 0.29, 0));
    cocoaCrate.add(this.makeCyl(0.12, 0.12, 0.24, 0xfef3c7, -0.15, 0.68, 0, 7));
    cocoaCrate.add(this.makeCyl(0.12, 0.12, 0.24, 0xfef3c7, 0.16, 0.68, 0, 7));
    this.registerProp(dynamicGroup, 'chalet_crate', 'Cocoa Crate', cocoaCrate, 4.6, 0, 1.5);

    const skiRack = new THREE.Group();
    skiRack.add(this.makeBox(0.95, 0.16, 0.45, 0x5c3317, 0, 0.08, 0));
    skiRack.add(this.makeBox(0.14, 1.7, 0.06, 0x22c55e, -0.25, 0.9, 0));
    skiRack.add(this.makeBox(0.14, 1.7, 0.06, 0xf59e0b, 0.0, 0.9, 0));
    skiRack.add(this.makeBox(0.14, 1.7, 0.06, 0xef4444, 0.25, 0.9, 0));
    this.registerProp(dynamicGroup, 'chalet_skirack', 'Ski Rack', skiRack, -4.9, 0, 1.4);
  }

  // =========================================================================
  // 9. GRAND SUMMIT APRÈS-SKI LODGE (y = 42!)
  // =========================================================================
  private buildSummitLodgeRoom(
    staticGroup: THREE.Group,
    dynamicGroup: THREE.Group,
    npcGroup: THREE.Group
  ): void {
    this.buildRoomShell(staticGroup, {
      wallColor: 0x7a4b2a,
      wainscotColor: 0x4b2e1a,
      trimColor: 0xd4a017,
      ceilingColor: 0x452716,
      beamColor: 0x2e190d,
      floorStyle: 'carpet',
      floorColorA: 0x6b2737,
      floorColorB: 0xd4a017,
      carpetBorderColor: 0xeab308,
    });

    this.addWallBanner(
      staticGroup,
      5.0,
      1.15,
      [0, 3.35, -ROOM_HALF_D + 0.06],
      0,
      '#3b0764',
      '#facc15',
      '🏔️ SUMMIT APRÈS-SKI LODGE',
      'ELEVATION 2,400M • VIP FONDUE & HEARTH',
      0xd97706,
      0.22
    );

    // Panoramic Snowy Peak Windows flanking Hearth on North wall
    for (const wx of [-4.6, 4.6]) {
      staticGroup.add(this.makeBox(2.8, 1.85, 0.08, 0xbae6fd, wx, 2.15, -ROOM_HALF_D + 0.08, 0.2, 0.1, 0x93c5fd, 0.58));
      staticGroup.add(this.makeBox(2.96, 0.14, 0.14, 0x451a03, wx, 3.1, -ROOM_HALF_D + 0.1));
      staticGroup.add(this.makeBox(2.96, 0.14, 0.14, 0x451a03, wx, 1.2, -ROOM_HALF_D + 0.1));
    }

    // Roaring Centerpiece Stone Hearth
    staticGroup.add(this.makeBox(2.9, 2.4, 1.25, 0x57534e, 0, 1.2, -5.15));
    staticGroup.add(this.makeBox(1.8, 2.0, 1.0, 0x44403c, 0, 3.4, -5.25));
    staticGroup.add(this.makeBox(1.65, 1.15, 0.6, 0x0c0a09, 0, 0.62, -4.75));
    // Golden antlers emblem above hearth
    staticGroup.add(this.makeBox(0.9, 0.12, 0.12, 0xfacc15, 0, 2.15, -4.48, 0.3, 0.75));
    staticGroup.add(this.makeBox(0.12, 0.42, 0.12, 0xfacc15, -0.42, 2.34, -4.48, 0.3, 0.75));
    staticGroup.add(this.makeBox(0.12, 0.42, 0.12, 0xfacc15, 0.42, 2.34, -4.48, 0.3, 0.75));

    const hearthFlame = new THREE.Group();
    hearthFlame.position.set(0, 0.46, -4.65);
    hearthFlame.add(
      new THREE.Mesh(
        new THREE.ConeGeometry(0.4, 0.9, 6),
        createFlatMat(this.resources, 0xf97316, 0.3, 0, 0xff6b00, 1.25)
      )
    );
    const hearthCore = new THREE.Mesh(
      new THREE.ConeGeometry(0.22, 0.58, 5),
      createFlatMat(this.resources, 0xfef08a, 0.2, 0, 0xfde047, 1.45)
    );
    hearthCore.position.y = -0.06;
    hearthFlame.add(hearthCore);
    this.roomRoot.add(hearthFlame);

    const hearthLight = new THREE.PointLight(0xff9238, 5.2, 14, 1.35);
    hearthLight.position.set(0, 1.25, -3.9);
    this.roomRoot.add(hearthLight);
    this.animatedGlows.push({
      kind: 'fire',
      light: hearthLight,
      mesh: hearthFlame,
      baseIntensity: 5.2,
      baseY: 0.46,
      pulseBoost: 0,
    });

    // Fancy Fondue & Espresso Bar on West Side
    staticGroup.add(this.makeBox(1.15, 1.06, 3.6, 0x451a03, -4.6, 0.53, -1.2));
    staticGroup.add(this.makeBox(1.32, 0.1, 3.76, 0xeab308, -4.6, 1.1, -1.2, 0.35, 0.6));
    // Bubbling Golden Cheese Fondue Pot
    staticGroup.add(this.makeCyl(0.26, 0.22, 0.26, 0xb91c1c, -4.55, 1.28, -1.2, 8));
    staticGroup.add(this.makeCyl(0.22, 0.22, 0.08, 0xfacc15, -4.55, 1.42, -1.2, 8, 0.3, 0.05, 0xf59e0b, 0.4));

    // Lodge Concierge NPC
    const concierge = this.registerNpc(npcGroup, {
      id: 'npc_lodge_concierge',
      name: 'Concierge Henri',
      x: -5.75,
      z: -1.2,
      yaw: Math.PI * 0.5,
      style: {
        shirtColor: 0x581c87,
        pantsColor: 0x1c1917,
        skinColor: 0xf5d0b5,
        hairColor: 0xe5e7eb,
        hatStyle: 'bowtie',
        hatColor: 0xfacc15,
      },
      greetQuotes: [
        'Bienvenue to the Summit Lodge! Try our VIP Cheese Fondue!',
        'Ah, the legendary Alpine Bin Driver! Warm yourself by the hearth!',
      ],
      panicQuotes: ['SACRÉ BLEU!! MY FONDUE!!', 'NOT AT 2,400 METRES!!'],
      koQuotes: ['Ugh... mon fromage...'],
      propAngryQuotes: ['MONSIEUR!! THOSE ARE SOLID GOLD SKI TROPHIES!!', 'MY VELVET ARMCHAIRS!!'],
    });

    this.stations.push(
      {
        id: 'summit_bar',
        localPos: new THREE.Vector3(-3.1, 0, -1.2),
        prompt: '🧀☕ [E] Summit Fondue & Cocoa ($18) — +70 HP & Full Stamina',
        cooldown: 1.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          if (!ctx.spendCash(18)) {
            ctx.showToast('Need $18 for Summit Fondue & Cocoa!', 'info');
            this.setNpcBubble(concierge, 'Eighteen dollars for ze finest Gruyère, monsieur!', 'annoyed', 2.8);
            return;
          }
          ctx.healPlayer(70);
          ctx.refillStamina(999);
          ctx.playSound('cash');
          ctx.playSound('heal');
          ctx.spawnPopup('+70 HP • FULL STAMINA', new THREE.Vector3(-4.2, INTERIOR_FLOOR_Y + 2.0, -1.2), 'green');
          ctx.showToast('🧀☕ VIP Summit Cheese Fondue & Spiced Cocoa! (+70 HP)', 'cash');
          if (concierge.state !== 'ko') {
            this.setNpcBubble(concierge, 'Magnifique! Finest fondue on the mountain!', 'cheer', 3.0);
          }
        },
      },
      {
        id: 'summit_hearth',
        localPos: new THREE.Vector3(0, 0, -3.2),
        prompt: '🔥 [E] Warm Up by Hearth — Free +35 HP',
        cooldown: 5.0,
        cooldownTimer: 0,
        onInteract: (ctx) => {
          ctx.healPlayer(35);
          ctx.refillStamina(40);
          ctx.playSound('heal');
          ctx.spawnPopup('🔥 +35 HP', new THREE.Vector3(0, INTERIOR_FLOOR_Y + 1.8, -4.1), 'gold');
          ctx.showToast('🔥 Roaring summit hearth! (+35 HP & +40 Stamina)', 'info');
          if (concierge.state !== 'ko') {
            this.setNpcBubble(concierge, 'Nothing warms the bones like the Summit Hearth!', 'cheer', 2.8);
          }
        },
      }
    );

    // Punchable Props
    const makeArmchair = (): THREE.Group => {
      const g = new THREE.Group();
      g.add(this.makeBox(0.95, 0.44, 0.9, 0x7f1d1d, 0, 0.24, 0));
      g.add(this.makeBox(0.95, 0.62, 0.22, 0x7f1d1d, 0, 0.72, -0.34));
      g.add(this.makeBox(0.2, 0.56, 0.9, 0x7f1d1d, -0.38, 0.42, 0));
      g.add(this.makeBox(0.2, 0.56, 0.9, 0x7f1d1d, 0.38, 0.42, 0));
      return g;
    };
    this.registerProp(dynamicGroup, 'summit_chair_1', 'Velvet Armchair', makeArmchair(), 3.2, 0, 1.6);
    this.registerProp(dynamicGroup, 'summit_chair_2', 'Velvet Armchair', makeArmchair(), 4.9, 0, -0.8);

    const trophyPedestal = new THREE.Group();
    trophyPedestal.add(this.makeBox(0.62, 0.96, 0.62, 0x451a03, 0, 0.48, 0));
    trophyPedestal.add(this.makeCyl(0.2, 0.1, 0.38, 0xfacc15, 0, 1.18, 0, 8, 0.25, 0.85));
    trophyPedestal.add(this.makeCyl(0.14, 0.18, 0.08, 0xeab308, 0, 0.99, 0, 8, 0.25, 0.85));
    this.registerProp(dynamicGroup, 'summit_trophy', 'Ski Trophy', trophyPedestal, 4.7, 0, -3.9);

    const fondueTbl = new THREE.Group();
    fondueTbl.add(this.makeCyl(0.65, 0.65, 0.1, 0x5c3317, 0, 0.68, 0, 8));
    fondueTbl.add(this.makeCyl(0.12, 0.18, 0.64, 0x3f2210, 0, 0.32, 0, 6));
    fondueTbl.add(this.makeCyl(0.18, 0.15, 0.2, 0xfacc15, 0, 0.82, 0, 8));
    this.registerProp(dynamicGroup, 'summit_table', 'Fondue Table', fondueTbl, 3.8, 0, 0.2);
  }
}
