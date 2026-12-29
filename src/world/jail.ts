import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { COLLISION_GROUPS, type SuburbLayout } from '../types';

export interface JailbreakCallbacks {
  onEscapedJail?: (method: 'keys' | 'vent' | 'wall') => void;
  onWallHit?: (hitsLeft: number, pos: THREE.Vector3) => void;
}

export interface SkyDropCallbacks {
  onDropCalled?: (targetPos: THREE.Vector3) => void;
  onDropImpact?: (impactPos: THREE.Vector3, crushedCount: number) => void;
}

interface BrickParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  active: boolean;
}

interface ShockDustPuff {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  active: boolean;
}

const MAX_BRICK_PARTICLES = 48;
const MAX_WALL_HITS = 3;
const MAX_ROOF_HP = 3;
const ROOF_Y = 3.85;
const ROOF_THICKNESS = 0.44;
const ROOF_IMPACT_SPEED_THRESHOLD = 6.5;
const KEYS_INTERACT_RANGE = 2.4;
const VENT_INTERACT_RANGE = 2.4;
const VENT_PUNCH_RANGE = 2.6;
const WALL_PROMPT_RANGE = 2.6;
const WALL_PUNCH_RANGE = 2.8;

const SKY_DROP_COOLDOWN = 8.0;
const SKY_DROP_HEIGHT = 34.0;
const SKY_DROP_INITIAL_VY = -24.0;
const SKY_DROP_IMPACT_Y = 1.85;
const SKY_DROP_BLAST_RADIUS = 11.5;

const STATIC_COLLISION_MASK =
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.RUBBISH |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

function flatMat(
  color: number,
  roughness = 0.78,
  metalness = 0.08,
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

function distXZ(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

/**
 * Manages the Police Station jail cell colliders and 3 interactive escape routes:
 * 1. Front Iron Bars Door + Dangling Golden Keyring ('keys')
 * 2. Loose Glowing Air Vent Grate ('vent')
 * 3. Cracked Weak Brick Wall ('wall')
 */
export class JailbreakController {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly layout: SuburbLayout;
  private readonly callbacks: JailbreakCallbacks;

  private readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  private readonly centerX: number;
  private readonly centerZ: number;
  private readonly widthX: number;
  private readonly depthZ: number;

  private readonly rootGroup = new THREE.Group();

  // Solid physics cell walls (active immediately so the cell is a real physical room)
  private readonly northWallBody: CANNON.Body;
  private readonly southWallBody: CANNON.Body;
  private readonly westWallBody: CANNON.Body;
  private readonly eastWallBody: CANNON.Body;
  private northWallActive = false;
  private southWallActive = false;
  private westWallActive = false;
  private eastWallActive = false;

  // Escape #1: Iron Bars Door & Dangling Keys (North wall, minZ)
  private readonly doorPivot = new THREE.Group();
  private readonly keyringGroup = new THREE.Group();
  private readonly keyGlowMat: THREE.MeshStandardMaterial;
  private readonly keyHaloMat: THREE.MeshBasicMaterial;
  private readonly keyHaloMesh: THREE.Mesh;
  private readonly keysAnchorPos = new THREE.Vector3();
  private doorUnlocked = false;
  private doorOpenProgress = 0;

  // Escape #2: Loose Glowing Air Vent Grate (South wall, maxZ)
  private readonly ventGratePivot = new THREE.Group();
  private readonly ventFrameGlowMat: THREE.MeshStandardMaterial;
  private readonly ventRestPos = new THREE.Vector3();
  private readonly ventAnchorPos = new THREE.Vector3();
  private ventPopped = false;
  private ventAnimating = false;
  private readonly ventVel = new THREE.Vector3();
  private readonly ventRotVel = new THREE.Vector3();
  private ventAnimAge = 0;

  // Escape #3: Cracked Weak Brick Wall (West wall, minX)
  private readonly brickWallGroup = new THREE.Group();
  private readonly brickPanelGroup = new THREE.Group();
  private readonly crackGlowMat: THREE.MeshStandardMaterial;
  private readonly brickMeshes: THREE.Mesh[] = [];
  private readonly crackMeshes: THREE.Mesh[] = [];
  private readonly wallAnchorPos = new THREE.Vector3();
  private wallHitsLeft = MAX_WALL_HITS;
  private wallShattered = false;
  private wallShakeTimer = 0;

  // Escape #4 / Destructible Roof Slab (always visible & solid until smashed!)
  private readonly roofGroup = new THREE.Group();
  private readonly roofPanelGroup = new THREE.Group();
  private readonly roofBody: CANNON.Body;
  private roofBodyActive = false;
  private readonly roofCrackMat: THREE.MeshStandardMaterial;
  private readonly roofCrackMeshes: THREE.Mesh[] = [];
  private readonly roofAnchorPos = new THREE.Vector3();
  private roofHp = MAX_ROOF_HP;
  private roofDestroyed = false;
  private roofShakeTimer = 0;
  private roofHitCooldown = 0;
  private pendingRoofDamage = 0;
  private updatedFromGameLoop = false;

  // Pooled brick particles
  private readonly brickParticles: BrickParticle[] = [];

  private isJailed = false;
  private elapsedTime = 0;

  constructor(
    scene: THREE.Scene,
    world: CANNON.World,
    layout: SuburbLayout,
    callbacks?: JailbreakCallbacks
  ) {
    this.scene = scene;
    this.world = world;
    this.layout = layout;
    this.callbacks = callbacks ?? {};

    const cb = layout.policeStation.cellBounds;
    this.bounds = {
      minX: cb.minX,
      maxX: cb.maxX,
      minZ: cb.minZ,
      maxZ: cb.maxZ,
    };
    this.widthX = Math.max(2.4, cb.maxX - cb.minX);
    this.depthZ = Math.max(2.4, cb.maxZ - cb.minZ);
    this.centerX = (cb.minX + cb.maxX) * 0.5;
    this.centerZ = (cb.minZ + cb.maxZ) * 0.5;

    this.keysAnchorPos.set(this.centerX, 1.2, this.bounds.minZ);
    this.ventAnchorPos.set(this.centerX, 0.72, this.bounds.maxZ);
    this.wallAnchorPos.set(this.bounds.minX, 1.32, this.centerZ);
    this.roofAnchorPos.set(this.centerX, ROOF_Y, this.centerZ);

    // Build solid physics wall bodies (added immediately in constructor below)
    const wallH = 3.2;
    const wallT = 0.36;
    const makeWallBody = (
      hx: number,
      hy: number,
      hz: number,
      px: number,
      py: number,
      pz: number
    ): CANNON.Body => {
      const body = new CANNON.Body({
        mass: 0,
        type: CANNON.Body.STATIC,
        shape: new CANNON.Box(new CANNON.Vec3(hx, hy, hz)),
        position: new CANNON.Vec3(px, py, pz),
        collisionFilterGroup: COLLISION_GROUPS.STATIC,
        collisionFilterMask: STATIC_COLLISION_MASK,
      });
      return body;
    };

    this.northWallBody = makeWallBody(
      this.widthX * 0.5 + wallT,
      wallH * 0.5,
      wallT * 0.5,
      this.centerX,
      wallH * 0.5,
      this.bounds.minZ - wallT * 0.5
    );
    this.southWallBody = makeWallBody(
      this.widthX * 0.5 + wallT,
      wallH * 0.5,
      wallT * 0.5,
      this.centerX,
      wallH * 0.5,
      this.bounds.maxZ + wallT * 0.5
    );
    this.westWallBody = makeWallBody(
      wallT * 0.5,
      wallH * 0.5,
      this.depthZ * 0.5 + wallT,
      this.bounds.minX - wallT * 0.5,
      wallH * 0.5,
      this.centerZ
    );
    this.eastWallBody = makeWallBody(
      wallT * 0.5,
      wallH * 0.5,
      this.depthZ * 0.5 + wallT,
      this.bounds.maxX + wallT * 0.5,
      wallH * 0.5,
      this.centerZ
    );

    // Static destructible roof slab collider (active immediately until shattered)
    const roofW = this.widthX + 0.9;
    const roofD = this.depthZ + 0.9;
    this.roofBody = makeWallBody(
      roofW * 0.5,
      ROOF_THICKNESS * 0.5,
      roofD * 0.5,
      this.centerX,
      ROOF_Y,
      this.centerZ
    );
    this.roofBody.addEventListener(
      'collide',
      (event: { body?: CANNON.Body; contact?: CANNON.ContactEquation }) => {
        if (this.roofDestroyed || this.roofHitCooldown > 0) return;
        const other = event.body;
        if (!other || other.mass <= 0) return;

        let impactSpeed = 0;
        if (
          event.contact &&
          typeof event.contact.getImpactVelocityAlongNormal === 'function'
        ) {
          impactSpeed = Math.abs(event.contact.getImpactVelocityAlongNormal());
        }
        const velSpeed = Math.hypot(
          other.velocity.x,
          other.velocity.y,
          other.velocity.z
        );
        const effectiveSpeed = Math.max(impactSpeed, velSpeed);

        if (effectiveSpeed > ROOF_IMPACT_SPEED_THRESHOLD) {
          const dmg =
            effectiveSpeed > 15.0 && other.mass >= 400
              ? MAX_ROOF_HP
              : effectiveSpeed > 11.5
                ? 2
                : 1;
          this.pendingRoofDamage += dmg;
          this.roofHitCooldown = 0.28;
        }
      }
    );

    // Process deferred physics roof damage right after each Cannon step
    // (safe body removal & works even when player is driving truck/mech!)
    this.world.addEventListener('postStep', () => {
      const stepDt = 1 / 60;
      if (this.roofHitCooldown > 0) {
        this.roofHitCooldown = Math.max(0, this.roofHitCooldown - stepDt);
      }
      if (this.pendingRoofDamage > 0 && !this.roofDestroyed) {
        const dmg = this.pendingRoofDamage;
        this.pendingRoofDamage = 0;
        this.damageJailRoof(dmg);
      }
      if (!this.updatedFromGameLoop) {
        this.updateRoofEffects(stepDt);
        this.updateBrickParticles(stepDt);
      }
      this.updatedFromGameLoop = false;
    });

    // Glowing materials shared by animated escape cues
    this.keyGlowMat = flatMat(0xffd700, 0.25, 0.82, 0xffb703, 0.85);
    this.keyHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffe066,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.keyHaloMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.16, 0.28, 16),
      this.keyHaloMat
    );

    this.ventFrameGlowMat = flatMat(0xffe033, 0.38, 0.35, 0xffd000, 0.95);
    this.crackGlowMat = flatMat(0xff8c1a, 0.3, 0.1, 0xff6b00, 0.95);
    this.roofCrackMat = flatMat(0x3a2a24, 0.55, 0.12, 0xff7b29, 0.28);

    this.buildIronBarsAndKeys();
    this.buildAirVent();
    this.buildCrackedBrickWall();
    this.buildDestructibleRoof();
    this.initBrickParticlePool();

    this.scene.add(this.rootGroup);
    this.scene.add(this.roofGroup);
    this.addWallBody('north');
    this.addWallBody('south');
    this.addWallBody('west');
    this.addWallBody('east');
    this.addRoofBody();
  }

  private buildIronBarsAndKeys(): void {
    const ironMat = flatMat(0x2e3640, 0.48, 0.72);
    const frameMat = flatMat(0x1f252c, 0.55, 0.65);
    const lockMat = flatMat(0xd4a017, 0.32, 0.78, 0x996515, 0.25);

    const doorW = Math.min(1.8, this.widthX * 0.48);
    const barH = 2.65;
    const minZ = this.bounds.minZ;

    // Top lintel & bottom sill across full north wall
    const topLintel = new THREE.Mesh(
      new THREE.BoxGeometry(this.widthX + 0.12, 0.14, 0.16),
      frameMat
    );
    topLintel.position.set(this.centerX, barH + 0.07, minZ);
    topLintel.castShadow = true;
    this.rootGroup.add(topLintel);

    // Side fixed iron bars flanking the hinged door
    const doorLeftX = this.centerX - doorW * 0.5;
    const doorRightX = this.centerX + doorW * 0.5;
    const barGeo = new THREE.CylinderGeometry(0.035, 0.035, barH, 6);

    const addFixedBars = (fromX: number, toX: number): void => {
      const span = toX - fromX;
      if (span <= 0.12) return;
      const count = Math.max(1, Math.floor(span / 0.28));
      for (let i = 0; i <= count; i++) {
        const bx = fromX + (span * i) / Math.max(1, count);
        const bar = new THREE.Mesh(barGeo, ironMat);
        bar.position.set(bx, barH * 0.5, minZ);
        bar.castShadow = true;
        this.rootGroup.add(bar);
      }
      // Mid crossbar
      const cross = new THREE.Mesh(
        new THREE.BoxGeometry(span, 0.07, 0.08),
        frameMat
      );
      cross.position.set((fromX + toX) * 0.5, barH * 0.5, minZ);
      this.rootGroup.add(cross);
    };

    addFixedBars(this.bounds.minX + 0.08, doorLeftX - 0.06);
    addFixedBars(doorRightX + 0.06, this.bounds.maxX - 0.08);

    // Hinged door pivot at left jamb of the doorway
    this.doorPivot.position.set(doorLeftX, 0, minZ);

    const doorTop = new THREE.Mesh(
      new THREE.BoxGeometry(doorW, 0.09, 0.09),
      frameMat
    );
    doorTop.position.set(doorW * 0.5, barH - 0.05, 0);
    const doorMid = new THREE.Mesh(
      new THREE.BoxGeometry(doorW, 0.08, 0.08),
      frameMat
    );
    doorMid.position.set(doorW * 0.5, barH * 0.48, 0);
    const doorBot = new THREE.Mesh(
      new THREE.BoxGeometry(doorW, 0.09, 0.09),
      frameMat
    );
    doorBot.position.set(doorW * 0.5, 0.08, 0);
    this.doorPivot.add(doorTop, doorMid, doorBot);

    const doorBars = 6;
    for (let i = 0; i <= doorBars; i++) {
      const bx = (doorW * i) / doorBars;
      const bar = new THREE.Mesh(barGeo, ironMat);
      bar.position.set(bx, barH * 0.5, 0);
      bar.castShadow = true;
      this.doorPivot.add(bar);
    }

    // Glowing lock plate on the right side of the iron door
    const lockPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.3, 0.14),
      lockMat
    );
    lockPlate.position.set(doorW - 0.18, 1.24, 0);
    this.doorPivot.add(lockPlate);

    this.rootGroup.add(this.doorPivot);

    // Wall peg + dangling golden keyring (+0.8m outside the north bars)
    const pegX = Math.min(this.bounds.maxX - 0.45, doorRightX + 0.45);
    const pegY = 1.48;
    const pegZ = minZ - 0.8;

    const pegPost = new THREE.Mesh(
      new THREE.CylinderGeometry(0.045, 0.055, 1.55, 6),
      flatMat(0x5c4033, 0.85)
    );
    pegPost.position.set(pegX, 0.775, pegZ - 0.08);
    pegPost.castShadow = true;
    const pegHook = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 0.24, 6),
      ironMat
    );
    pegHook.rotation.x = Math.PI * 0.5;
    pegHook.position.set(pegX, pegY, pegZ);
    this.rootGroup.add(pegPost, pegHook);

    this.keyringGroup.position.set(pegX, pegY - 0.06, pegZ + 0.04);

    // Big chunky golden keyring + 3 hanging keys
    const ringMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.11, 0.024, 7, 14),
      this.keyGlowMat
    );
    this.keyringGroup.add(ringMesh);

    const keyAngles = [-0.42, 0.0, 0.42];
    for (let i = 0; i < keyAngles.length; i++) {
      const keyGroup = new THREE.Group();
      keyGroup.position.set(0, -0.09, 0);
      keyGroup.rotation.z = keyAngles[i];
      const bow = new THREE.Mesh(
        new THREE.TorusGeometry(0.042, 0.015, 6, 10),
        this.keyGlowMat
      );
      bow.position.y = -0.04;
      const shaft = new THREE.Mesh(
        new THREE.BoxGeometry(0.026, 0.19, 0.018),
        this.keyGlowMat
      );
      shaft.position.y = -0.16;
      const tooth1 = new THREE.Mesh(
        new THREE.BoxGeometry(0.06, 0.028, 0.018),
        this.keyGlowMat
      );
      tooth1.position.set(0.03, -0.21, 0);
      const tooth2 = new THREE.Mesh(
        new THREE.BoxGeometry(0.048, 0.026, 0.018),
        this.keyGlowMat
      );
      tooth2.position.set(0.024, -0.25, 0);
      keyGroup.add(bow, shaft, tooth1, tooth2);
      this.keyringGroup.add(keyGroup);
    }

    this.keyHaloMesh.position.set(0, -0.1, 0);
    this.keyringGroup.add(this.keyHaloMesh);
    this.rootGroup.add(this.keyringGroup);
  }

  private buildAirVent(): void {
    const ventW = 1.24;
    const ventH = 0.88;
    const vx = this.centerX;
    const vy = 0.72;
    const vz = this.bounds.maxZ - 0.04;

    // Dark recessed duct cavity on the south wall
    const ductBack = new THREE.Mesh(
      new THREE.BoxGeometry(ventW - 0.1, ventH - 0.1, 0.12),
      flatMat(0x0b0e14, 0.95, 0.0)
    );
    ductBack.position.set(vx, vy, vz + 0.04);
    this.rootGroup.add(ductBack);

    // Glowing yellow-outlined outer frame so the escape vent stands out immediately
    const frameThick = 0.08;
    const topBar = new THREE.Mesh(
      new THREE.BoxGeometry(ventW + frameThick * 2, frameThick, 0.1),
      this.ventFrameGlowMat
    );
    topBar.position.set(vx, vy + ventH * 0.5 + frameThick * 0.5, vz);
    const botBar = new THREE.Mesh(
      new THREE.BoxGeometry(ventW + frameThick * 2, frameThick, 0.1),
      this.ventFrameGlowMat
    );
    botBar.position.set(vx, vy - ventH * 0.5 - frameThick * 0.5, vz);
    const leftBar = new THREE.Mesh(
      new THREE.BoxGeometry(frameThick, ventH, 0.1),
      this.ventFrameGlowMat
    );
    leftBar.position.set(vx - ventW * 0.5 - frameThick * 0.5, vy, vz);
    const rightBar = new THREE.Mesh(
      new THREE.BoxGeometry(frameThick, ventH, 0.1),
      this.ventFrameGlowMat
    );
    rightBar.position.set(vx + ventW * 0.5 + frameThick * 0.5, vy, vz);
    this.rootGroup.add(topBar, botBar, leftBar, rightBar);

    // Loose metal slotted grate (slightly askew so it looks poppable!)
    this.ventRestPos.set(vx, vy, vz - 0.04);
    this.ventGratePivot.position.copy(this.ventRestPos);
    this.ventGratePivot.rotation.set(0.06, 0, -0.07);

    const grateMat = flatMat(0x8c9aa8, 0.42, 0.68);
    const screwMat = flatMat(0xffe066, 0.35, 0.5, 0xffaa00, 0.35);

    const borderTop = new THREE.Mesh(
      new THREE.BoxGeometry(ventW, 0.07, 0.05),
      grateMat
    );
    borderTop.position.y = ventH * 0.5 - 0.035;
    const borderBot = new THREE.Mesh(
      new THREE.BoxGeometry(ventW, 0.07, 0.05),
      grateMat
    );
    borderBot.position.y = -ventH * 0.5 + 0.035;
    const borderL = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, ventH, 0.05),
      grateMat
    );
    borderL.position.x = -ventW * 0.5 + 0.035;
    const borderR = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, ventH, 0.05),
      grateMat
    );
    borderR.position.x = ventW * 0.5 - 0.035;
    this.ventGratePivot.add(borderTop, borderBot, borderL, borderR);

    // Horizontal louvers
    const louverCount = 6;
    for (let i = 0; i < louverCount; i++) {
      const ly = -ventH * 0.36 + (ventH * 0.72 * i) / (louverCount - 1);
      const louver = new THREE.Mesh(
        new THREE.BoxGeometry(ventW - 0.14, 0.05, 0.04),
        grateMat
      );
      louver.position.y = ly;
      louver.rotation.x = 0.35;
      louver.castShadow = true;
      this.ventGratePivot.add(louver);
    }

    // 3 visible loose corner bolts (top-right bolt missing for comedic detail!)
    const boltOffsets: Array<[number, number]> = [
      [-ventW * 0.44, ventH * 0.42],
      [-ventW * 0.44, -ventH * 0.42],
      [ventW * 0.44, -ventH * 0.42],
    ];
    for (const [bx, by] of boltOffsets) {
      const bolt = new THREE.Mesh(
        new THREE.CylinderGeometry(0.028, 0.028, 0.08, 6),
        screwMat
      );
      bolt.rotation.x = Math.PI * 0.5;
      bolt.position.set(bx, by, -0.025);
      this.ventGratePivot.add(bolt);
    }

    this.rootGroup.add(this.ventGratePivot);
  }

  private buildCrackedBrickWall(): void {
    const wx = this.bounds.minX + 0.04;
    const wz = this.centerZ;
    const panelZSpan = Math.min(2.35, this.depthZ * 0.62);
    const panelH = 2.55;

    this.brickWallGroup.position.set(wx, 0, wz);
    this.brickWallGroup.add(this.brickPanelGroup);

    const brickColors = [0xb34b38, 0x9c3f2e, 0xc25941, 0x8d3a2c, 0xa84735];
    const brickMats = brickColors.map((c) => flatMat(c, 0.88, 0.04));
    const mortarBackMat = flatMat(0x473934, 0.92, 0.0);

    // Subtle dark mortar backing slab inside the smashable panel
    const backing = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, panelH, panelZSpan),
      mortarBackMat
    );
    backing.position.set(-0.04, panelH * 0.5, 0);
    backing.castShadow = true;
    backing.receiveShadow = true;
    this.brickPanelGroup.add(backing);

    // Staggered brick blocks
    const rows = 7;
    const cols = 4;
    const brickH = panelH / rows - 0.045;
    const brickLen = panelZSpan / cols - 0.05;

    for (let r = 0; r < rows; r++) {
      const rowOffset = r % 2 === 0 ? 0 : brickLen * 0.25;
      const by = (r + 0.5) * (panelH / rows);
      for (let c = 0; c < cols; c++) {
        const bz = -panelZSpan * 0.5 + (c + 0.5) * (panelZSpan / cols) + (c === cols - 1 ? 0 : rowOffset * 0.35);
        const brick = new THREE.Mesh(
          new THREE.BoxGeometry(0.24, brickH, brickLen * 0.94),
          brickMats[(r * 3 + c) % brickMats.length]
        );
        brick.position.set(0.02, by, THREE.MathUtils.clamp(bz, -panelZSpan * 0.44, panelZSpan * 0.44));
        brick.castShadow = true;
        brick.receiveShadow = true;
        this.brickPanelGroup.add(brick);
        this.brickMeshes.push(brick);
      }
    }

    // Jagged glowing orange mortar crack segments on BOTH inner (+X) and outer (-X) faces
    const crackSegments: Array<[number, number, number, number]> = [
      // [y, z, length, rotX]
      [1.35, 0.0, 0.95, 0.48],
      [1.82, 0.32, 0.72, -0.55],
      [0.88, -0.28, 0.78, -0.42],
      [1.25, -0.35, 0.64, 0.72],
      [1.56, 0.45, 0.56, 0.35],
      [0.62, 0.22, 0.62, 0.62],
    ];
    for (const [cy, cz, len, rotX] of crackSegments) {
      const crack = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.055, len),
        this.crackGlowMat
      );
      crack.position.set(0.02, cy, cz);
      crack.rotation.x = rotX;
      this.brickPanelGroup.add(crack);
      this.crackMeshes.push(crack);
    }

    this.rootGroup.add(this.brickWallGroup);
  }

  private buildDestructibleRoof(): void {
    const roofW = this.widthX + 0.9;
    const roofD = this.depthZ + 0.9;
    const skylightW = Math.min(3.8, this.widthX * 0.48);
    const skylightD = Math.min(3.8, this.depthZ * 0.48);
    const sideBandW = (roofW - skylightW) * 0.5;
    const sideBandD = (roofD - skylightD) * 0.5;

    const concreteMat = flatMat(0x6c7785, 0.88, 0.08);
    const fasciaSteelMat = flatMat(0x334155, 0.5, 0.62);
    const corrugatedMat = flatMat(0x526071, 0.62, 0.48);
    const barIronMat = flatMat(0x252d36, 0.45, 0.76);
    const skylightGlassMat = new THREE.MeshStandardMaterial({
      color: 0x93c5fd,
      roughness: 0.22,
      metalness: 0.15,
      transparent: true,
      opacity: 0.32,
      flatShading: true,
    });

    this.roofGroup.name = 'JailDestructibleRoof';
    this.roofGroup.position.set(this.centerX, ROOF_Y, this.centerZ);
    this.roofGroup.add(this.roofPanelGroup);

    // 1. Thick concrete roof slab perimeter framing the central barred skylight
    const northSlab = new THREE.Mesh(
      new THREE.BoxGeometry(roofW, ROOF_THICKNESS, sideBandD),
      concreteMat
    );
    northSlab.position.set(0, 0, -(skylightD + sideBandD) * 0.5);
    northSlab.castShadow = true;
    northSlab.receiveShadow = true;

    const southSlab = new THREE.Mesh(
      new THREE.BoxGeometry(roofW, ROOF_THICKNESS, sideBandD),
      concreteMat
    );
    southSlab.position.set(0, 0, (skylightD + sideBandD) * 0.5);
    southSlab.castShadow = true;
    southSlab.receiveShadow = true;

    const westSlab = new THREE.Mesh(
      new THREE.BoxGeometry(sideBandW, ROOF_THICKNESS, skylightD),
      concreteMat
    );
    westSlab.position.set(-(skylightW + sideBandW) * 0.5, 0, 0);
    westSlab.castShadow = true;
    westSlab.receiveShadow = true;

    const eastSlab = new THREE.Mesh(
      new THREE.BoxGeometry(sideBandW, ROOF_THICKNESS, skylightD),
      concreteMat
    );
    eastSlab.position.set((skylightW + sideBandW) * 0.5, 0, 0);
    eastSlab.castShadow = true;
    eastSlab.receiveShadow = true;

    this.roofPanelGroup.add(northSlab, southSlab, westSlab, eastSlab);

    // 2. Heavy steel perimeter drip-edge fascia trim
    const trimH = ROOF_THICKNESS + 0.08;
    const trimT = 0.16;
    const trimN = new THREE.Mesh(new THREE.BoxGeometry(roofW + 0.16, trimH, trimT), fasciaSteelMat);
    trimN.position.set(0, 0.02, -roofD * 0.5);
    const trimS = new THREE.Mesh(new THREE.BoxGeometry(roofW + 0.16, trimH, trimT), fasciaSteelMat);
    trimS.position.set(0, 0.02, roofD * 0.5);
    const trimW = new THREE.Mesh(new THREE.BoxGeometry(trimT, trimH, roofD + 0.16), fasciaSteelMat);
    trimW.position.set(-roofW * 0.5, 0.02, 0);
    const trimE = new THREE.Mesh(new THREE.BoxGeometry(trimT, trimH, roofD + 0.16), fasciaSteelMat);
    trimE.position.set(roofW * 0.5, 0.02, 0);
    this.roofPanelGroup.add(trimN, trimS, trimW, trimE);

    // 3. Corrugated metal rib strips across top concrete bays
    const ribCount = 8;
    const ribSpacing = (roofW - 0.8) / (ribCount - 1);
    for (let i = 0; i < ribCount; i++) {
      const rx = -roofW * 0.5 + 0.4 + i * ribSpacing;
      const northRib = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.08, sideBandD - 0.25),
        corrugatedMat
      );
      northRib.position.set(rx, ROOF_THICKNESS * 0.5 + 0.04, -(skylightD + sideBandD) * 0.5);
      const southRib = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.08, sideBandD - 0.25),
        corrugatedMat
      );
      southRib.position.set(rx, ROOF_THICKNESS * 0.5 + 0.04, (skylightD + sideBandD) * 0.5);
      this.roofPanelGroup.add(northRib, southRib);
    }

    // 4. Reinforced skylight steel curb + translucent glass + heavy iron jail bars
    const curbH = 0.2;
    const curbT = 0.14;
    const curbY = ROOF_THICKNESS * 0.5 + curbH * 0.5;
    const curbN = new THREE.Mesh(new THREE.BoxGeometry(skylightW + curbT * 2, curbH, curbT), fasciaSteelMat);
    curbN.position.set(0, curbY, -skylightD * 0.5);
    const curbS = new THREE.Mesh(new THREE.BoxGeometry(skylightW + curbT * 2, curbH, curbT), fasciaSteelMat);
    curbS.position.set(0, curbY, skylightD * 0.5);
    const curbW = new THREE.Mesh(new THREE.BoxGeometry(curbT, curbH, skylightD), fasciaSteelMat);
    curbW.position.set(-skylightW * 0.5, curbY, 0);
    const curbE = new THREE.Mesh(new THREE.BoxGeometry(curbT, curbH, skylightD), fasciaSteelMat);
    curbE.position.set(skylightW * 0.5, curbY, 0);
    this.roofPanelGroup.add(curbN, curbS, curbW, curbE);

    const glassPane = new THREE.Mesh(
      new THREE.BoxGeometry(skylightW - 0.08, 0.06, skylightD - 0.08),
      skylightGlassMat
    );
    glassPane.position.set(0, 0.06, 0);
    this.roofPanelGroup.add(glassPane);

    // Skylight iron bars (cross-grid so cell ceiling reads clearly from both inside & outside)
    const barGeoX = new THREE.CylinderGeometry(0.045, 0.045, skylightW + 0.1, 6);
    barGeoX.rotateZ(Math.PI * 0.5);
    const barGeoZ = new THREE.CylinderGeometry(0.045, 0.045, skylightD + 0.1, 6);
    barGeoZ.rotateX(Math.PI * 0.5);

    const skyBarCount = 7;
    for (let i = 1; i <= skyBarCount; i++) {
      const bz = -skylightD * 0.5 + (skylightD * i) / (skyBarCount + 1);
      const bar = new THREE.Mesh(barGeoX, barIronMat);
      bar.position.set(0, 0.14, bz);
      bar.castShadow = true;
      this.roofPanelGroup.add(bar);
    }
    for (const bx of [-skylightW * 0.26, 0, skylightW * 0.26]) {
      const crossBar = new THREE.Mesh(barGeoZ, barIronMat);
      crossBar.position.set(bx, 0.18, 0);
      crossBar.castShadow = true;
      this.roofPanelGroup.add(crossBar);
    }

    // 5. Subtle structural crack overlays across top & underside concrete faces
    const crackConfigs: Array<[number, number, number, number]> = [
      // [x, z, length, rotY]
      [-2.4, -2.5, 2.3, 0.42],
      [2.1, -2.8, 2.1, -0.58],
      [-2.7, 2.3, 2.4, -0.36],
      [2.5, 2.5, 2.2, 0.52],
      [-3.1, 0.2, 2.6, 1.38],
      [3.0, -0.4, 2.5, -1.25],
    ];
    for (const [cx, cz, len, rotY] of crackConfigs) {
      const crack = new THREE.Mesh(
        new THREE.BoxGeometry(len, ROOF_THICKNESS + 0.06, 0.075),
        this.roofCrackMat
      );
      crack.position.set(cx, 0.01, cz);
      crack.rotation.y = rotY;
      this.roofPanelGroup.add(crack);
      this.roofCrackMeshes.push(crack);
    }
  }

  private initBrickParticlePool(): void {
    const geo = new THREE.BoxGeometry(0.24, 0.14, 0.36);
    const colors = [0xb34b38, 0x9c3f2e, 0xc96249, 0x6b584f];
    const mats = colors.map((c) => flatMat(c, 0.88, 0.04));

    for (let i = 0; i < MAX_BRICK_PARTICLES; i++) {
      const mesh = new THREE.Mesh(geo, mats[i % mats.length]);
      mesh.visible = false;
      mesh.castShadow = true;
      this.scene.add(mesh);
      this.brickParticles.push({
        mesh,
        vel: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        age: 0,
        maxAge: 2.0,
        active: false,
      });
    }
  }

  private spawnBrickBurst(origin: THREE.Vector3, count: number, speedScale: number): void {
    let spawned = 0;
    for (let i = 0; i < this.brickParticles.length && spawned < count; i++) {
      const p = this.brickParticles[i];
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.maxAge = 1.6 + Math.random() * 1.1;
      p.mesh.visible = true;
      p.mesh.position.set(
        origin.x + (Math.random() - 0.5) * 0.35,
        origin.y + (Math.random() - 0.5) * 1.35,
        origin.z + (Math.random() - 0.5) * 1.6
      );
      p.mesh.rotation.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI,
        Math.random() * Math.PI
      );
      const scale = 0.65 + Math.random() * 0.7;
      p.mesh.scale.setScalar(scale);

      // Blast mostly outward (-X) and a few chunks back into the cell (+X)
      const dirX = Math.random() < 0.72 ? -(2.2 + Math.random() * 5.2) : 1.0 + Math.random() * 2.5;
      p.vel.set(
        dirX * speedScale,
        (2.4 + Math.random() * 4.8) * speedScale,
        (Math.random() - 0.5) * 5.4 * speedScale
      );
      p.rotVel.set(
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 12
      );
      spawned++;
    }
  }

  private spawnRoofBurst(origin: THREE.Vector3, count: number, speedScale: number): void {
    let spawned = 0;
    for (let i = 0; i < this.brickParticles.length && spawned < count; i++) {
      const p = this.brickParticles[i];
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.maxAge = 1.8 + Math.random() * 1.1;
      p.mesh.visible = true;

      const offsetX = (Math.random() - 0.5) * this.widthX * 0.85;
      const offsetZ = (Math.random() - 0.5) * this.depthZ * 0.85;
      p.mesh.position.set(
        origin.x + offsetX,
        origin.y + (Math.random() - 0.5) * 0.35,
        origin.z + offsetZ
      );
      p.mesh.rotation.set(
        Math.random() * Math.PI,
        Math.random() * Math.PI,
        Math.random() * Math.PI
      );
      const scale = 0.85 + Math.random() * 0.85;
      p.mesh.scale.setScalar(scale);

      const radialLen = Math.max(0.2, Math.hypot(offsetX, offsetZ));
      const outX = offsetX / radialLen;
      const outZ = offsetZ / radialLen;
      const outSpeed = (2.6 + Math.random() * 5.4) * speedScale;
      // Mix of downward collapse chunks and upward/outward explosion chunks
      const vy = (Math.random() < 0.58 ? -(1.2 + Math.random() * 4.0) : 1.8 + Math.random() * 4.2) * speedScale;

      p.vel.set(outX * outSpeed, vy, outZ * outSpeed);
      p.rotVel.set(
        (Math.random() - 0.5) * 13,
        (Math.random() - 0.5) * 13,
        (Math.random() - 0.5) * 13
      );
      spawned++;
    }
  }

  private addRoofBody(): void {
    if (!this.roofBodyActive) {
      this.world.addBody(this.roofBody);
      this.roofBodyActive = true;
    }
  }

  private removeRoofBody(): void {
    if (this.roofBodyActive) {
      this.world.removeBody(this.roofBody);
      this.roofBodyActive = false;
    }
  }

  public isRoofDestroyed(): boolean {
    return this.roofDestroyed;
  }

  public getRoofHp(): number {
    return this.roofHp;
  }

  public damageJailRoof(amount = 1): boolean {
    if (this.roofDestroyed || amount <= 0) return false;

    this.roofHp = Math.max(0, this.roofHp - amount);
    this.roofShakeTimer = 0.28;
    const hitPos = this.roofAnchorPos.clone();

    if (this.roofHp > 0) {
      const damageStep = MAX_ROOF_HP - this.roofHp;
      const crackScale = 1.0 + damageStep * 0.55;
      for (let i = 0; i < this.roofCrackMeshes.length; i++) {
        this.roofCrackMeshes[i].scale.set(1.0 + damageStep * 0.16, 1.0, crackScale);
      }
      this.roofCrackMat.emissiveIntensity = 0.35 + damageStep * 0.45;
      this.spawnRoofBurst(hitPos, 10, 0.85);
      this.callbacks.onWallHit?.(this.roofHp, hitPos);
    } else {
      this.roofDestroyed = true;
      this.roofGroup.visible = false;
      this.removeRoofBody();
      this.spawnRoofBurst(hitPos, 28, 1.25);
      this.callbacks.onWallHit?.(0, hitPos);
    }

    return true;
  }

  private addWallBody(which: 'north' | 'south' | 'west' | 'east'): void {
    if (which === 'north' && !this.northWallActive) {
      this.world.addBody(this.northWallBody);
      this.northWallActive = true;
    } else if (which === 'south' && !this.southWallActive) {
      this.world.addBody(this.southWallBody);
      this.southWallActive = true;
    } else if (which === 'west' && !this.westWallActive) {
      this.world.addBody(this.westWallBody);
      this.westWallActive = true;
    } else if (which === 'east' && !this.eastWallActive) {
      this.world.addBody(this.eastWallBody);
      this.eastWallActive = true;
    }
  }

  private removeWallBody(which: 'north' | 'south' | 'west' | 'east'): void {
    if (which === 'north' && this.northWallActive) {
      this.world.removeBody(this.northWallBody);
      this.northWallActive = false;
    } else if (which === 'south' && this.southWallActive) {
      this.world.removeBody(this.southWallBody);
      this.southWallActive = false;
    } else if (which === 'west' && this.westWallActive) {
      this.world.removeBody(this.westWallBody);
      this.westWallActive = false;
    } else if (which === 'east' && this.eastWallActive) {
      this.world.removeBody(this.eastWallBody);
      this.eastWallActive = false;
    }
  }

  /**
   * Locks the player inside the cell and resets all 3 glowing escape opportunities.
   */
  public activateJail(): void {
    this.isJailed = true;

    // Activate all 4 solid cell walls
    this.addWallBody('north');
    this.addWallBody('south');
    this.addWallBody('west');
    this.addWallBody('east');

    // Reset Escape #1: Door closed & keyring hanging
    this.doorUnlocked = false;
    this.doorOpenProgress = 0;
    this.doorPivot.rotation.y = 0;
    this.keyringGroup.visible = true;

    // Reset Escape #2: Air vent attached & glowing
    this.ventPopped = false;
    this.ventAnimating = false;
    this.ventAnimAge = 0;
    this.ventGratePivot.visible = true;
    this.ventGratePivot.position.copy(this.ventRestPos);
    this.ventGratePivot.rotation.set(0.06, 0, -0.07);

    // Reset Escape #3: Cracked wall intact with 3 hits left
    this.wallHitsLeft = MAX_WALL_HITS;
    this.wallShattered = false;
    this.wallShakeTimer = 0;
    this.brickPanelGroup.visible = true;
    this.brickPanelGroup.position.set(0, 0, 0);
    for (let i = 0; i < this.brickMeshes.length; i++) {
      this.brickMeshes[i].visible = true;
    }
    for (let i = 0; i < this.crackMeshes.length; i++) {
      this.crackMeshes[i].scale.set(1, 1, 1);
    }

    // Reset Destructible Roof: intact and solid overhead
    this.roofHp = MAX_ROOF_HP;
    this.roofDestroyed = false;
    this.roofShakeTimer = 0;
    this.roofHitCooldown = 0;
    this.pendingRoofDamage = 0;
    this.roofGroup.visible = true;
    this.roofPanelGroup.position.set(0, 0, 0);
    this.roofCrackMat.emissiveIntensity = 0.28;
    for (let i = 0; i < this.roofCrackMeshes.length; i++) {
      this.roofCrackMeshes[i].scale.set(1, 1, 1);
    }
    this.addRoofBody();

    // Clear old brick debris
    for (let i = 0; i < this.brickParticles.length; i++) {
      this.brickParticles[i].active = false;
      this.brickParticles[i].mesh.visible = false;
    }
  }

  public isPlayerInJail(): boolean {
    return this.isJailed;
  }

  private distToKeys(x: number, z: number): number {
    return Math.min(
      distXZ(x, z, this.keysAnchorPos.x, this.keysAnchorPos.z),
      distXZ(x, z, this.keyringGroup.position.x, this.keyringGroup.position.z)
    );
  }

  public getActivePrompt(playerPos: THREE.Vector3): string | null {
    const dKeys = this.distToKeys(playerPos.x, playerPos.z);
    const dVent = distXZ(playerPos.x, playerPos.z, this.ventAnchorPos.x, this.ventAnchorPos.z);
    const dWall = distXZ(playerPos.x, playerPos.z, this.wallAnchorPos.x, this.wallAnchorPos.z);

    let bestDist = Infinity;
    let prompt: string | null = null;

    if (!this.doorUnlocked && dKeys < KEYS_INTERACT_RANGE && dKeys < bestDist) {
      bestDist = dKeys;
      prompt = this.isJailed
        ? "🔑 [E / SPACE] Snatch Guard's Keys & Unlock Cell Door!"
        : "🔑 [E / SPACE / PUNCH] Grab Guard's Keys & Unlock Cell Door";
    }
    if (!this.ventPopped && dVent < VENT_INTERACT_RANGE && dVent < bestDist) {
      bestDist = dVent;
      prompt = this.isJailed
        ? '🔩 [E / SPACE / PUNCH] Pop Loose Air Vent & Crawl Out!'
        : '🔩 [E / SPACE / PUNCH] Pop Loose Air Vent';
    }
    if (!this.wallShattered && dWall < WALL_PROMPT_RANGE && dWall < bestDist) {
      bestDist = dWall;
      const hitsLabel = this.wallHitsLeft === 1 ? '1 hit left' : `${this.wallHitsLeft} hits left`;
      prompt = `🧱 [PUNCH F / X] Smash Cracked Wall (${hitsLabel})!`;
    }
    const inRoofXZ =
      playerPos.x >= this.bounds.minX - 0.65 &&
      playerPos.x <= this.bounds.maxX + 0.65 &&
      playerPos.z >= this.bounds.minZ - 0.65 &&
      playerPos.z <= this.bounds.maxZ + 0.65;
    if (!prompt && !this.roofDestroyed && inRoofXZ && playerPos.y > 1.7) {
      const roofLabel = this.roofHp === 1 ? '1 hit left' : `${this.roofHp} hits left`;
      prompt = `🏗️ [PUNCH F / X] Smash Jail Roof (${roofLabel})!`;
    }

    return prompt;
  }

  private triggerKeysEscape(): void {
    const wasJailed = this.isJailed;
    this.doorUnlocked = true;
    this.keyringGroup.visible = false;
    this.removeWallBody('north');
    this.isJailed = false;
    if (wasJailed) {
      this.callbacks.onEscapedJail?.('keys');
    }
  }

  private triggerVentEscape(
    playerPos: THREE.Vector3,
    teleportPlayer?: (pos: THREE.Vector3) => void
  ): void {
    const wasJailed = this.isJailed;
    this.ventPopped = true;
    this.ventAnimating = true;
    this.ventAnimAge = 0;
    this.ventVel.set((Math.random() - 0.5) * 1.4, 2.2, -3.4);
    this.ventRotVel.set(5.5, 2.8, 3.6);
    this.removeWallBody('south');

    if (wasJailed) {
      const exitY = Math.max(0.84, playerPos.y, this.layout.policeStation.cellSpawnPos.y);
      const exitPos = new THREE.Vector3(this.centerX, exitY, this.bounds.maxZ + 1.8);
      teleportPlayer?.(exitPos);
      this.isJailed = false;
      this.callbacks.onEscapedJail?.('vent');
    }
  }

  public tryInteract(
    playerPos: THREE.Vector3,
    teleportPlayer?: (pos: THREE.Vector3) => void
  ): boolean {
    const dKeys = !this.doorUnlocked
      ? this.distToKeys(playerPos.x, playerPos.z)
      : Infinity;
    const dVent = !this.ventPopped
      ? distXZ(playerPos.x, playerPos.z, this.ventAnchorPos.x, this.ventAnchorPos.z)
      : Infinity;

    const canKeys = dKeys < KEYS_INTERACT_RANGE;
    const canVent = dVent < VENT_INTERACT_RANGE;

    if (!canKeys && !canVent) return false;

    if (canKeys && (!canVent || dKeys <= dVent)) {
      this.triggerKeysEscape();
      return true;
    }

    this.triggerVentEscape(playerPos, teleportPlayer);
    return true;
  }

  public handlePlayerPunch(
    punchPos: THREE.Vector3,
    teleportPlayer?: (pos: THREE.Vector3) => void
  ): boolean {
    const inRoofXZ =
      punchPos.x >= this.bounds.minX - 0.65 &&
      punchPos.x <= this.bounds.maxX + 0.65 &&
      punchPos.z >= this.bounds.minZ - 0.65 &&
      punchPos.z <= this.bounds.maxZ + 0.65;
    const nearRoofY =
      punchPos.y >= ROOF_Y - 1.95 && punchPos.y <= ROOF_Y + 1.65;

    // High airborne punch near the jail ceiling (or punching down from atop the roof) prioritizes smashing the roof!
    if (!this.roofDestroyed && inRoofXZ && punchPos.y >= ROOF_Y - 1.65 && punchPos.y <= ROOF_Y + 1.65) {
      return this.damageJailRoof(1);
    }

    // Allow punching walls, air vent, or lock/keys from inside OR outside the cell at cell level
    if (punchPos.y < ROOF_Y - 0.4) {
      const dWall = !this.wallShattered
        ? distXZ(punchPos.x, punchPos.z, this.wallAnchorPos.x, this.wallAnchorPos.z)
        : Infinity;
      const dVent = !this.ventPopped
        ? distXZ(punchPos.x, punchPos.z, this.ventAnchorPos.x, this.ventAnchorPos.z)
        : Infinity;
      const dKeys = !this.doorUnlocked
        ? this.distToKeys(punchPos.x, punchPos.z)
        : Infinity;

      if (dWall < WALL_PUNCH_RANGE && dWall <= dVent) {
        this.wallHitsLeft = Math.max(0, this.wallHitsLeft - 1);
        this.wallShakeTimer = 0.28;

        const hitPos = this.wallAnchorPos.clone();

        if (this.wallHitsLeft > 0) {
          // Knock out a few visual bricks & widen the glowing cracks
          const damageStep = MAX_WALL_HITS - this.wallHitsLeft;
          const hideCount = damageStep * 4;
          for (let i = 0; i < Math.min(hideCount, this.brickMeshes.length); i++) {
            const brickIdx = (i * 7 + 5) % this.brickMeshes.length;
            this.brickMeshes[brickIdx].visible = false;
          }
          const crackScale = 1.0 + damageStep * 0.42;
          for (let i = 0; i < this.crackMeshes.length; i++) {
            this.crackMeshes[i].scale.set(1.0, crackScale, 1.0 + damageStep * 0.14);
          }

          this.spawnBrickBurst(hitPos, 8, 0.85);
          this.callbacks.onWallHit?.(this.wallHitsLeft, hitPos);
        } else {
          // Shatter the entire brick panel cleanly!
          const wasJailed = this.isJailed;
          this.wallShattered = true;
          this.brickPanelGroup.visible = false;
          this.spawnBrickBurst(hitPos, 24, 1.25);
          this.callbacks.onWallHit?.(0, hitPos);

          this.removeWallBody('west');
          this.isJailed = false;
          if (wasJailed) {
            this.callbacks.onEscapedJail?.('wall');
          }
        }
        return true;
      }

      if (dVent < VENT_PUNCH_RANGE) {
        this.triggerVentEscape(punchPos, teleportPlayer);
        return true;
      }

      if (!this.isJailed && dKeys < KEYS_INTERACT_RANGE) {
        this.triggerKeysEscape();
        return true;
      }
    }

    if (!this.roofDestroyed && inRoofXZ && nearRoofY) {
      return this.damageJailRoof(1);
    }

    return false;
  }

  private updateRoofEffects(safeDt: number): void {
    if (!this.roofDestroyed) {
      const damageBoost = (MAX_ROOF_HP - this.roofHp) * 0.38;
      if (damageBoost > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(this.elapsedTime * (4.2 + damageBoost * 3.5));
        this.roofCrackMat.emissiveIntensity = 0.35 + damageBoost + pulse * 0.45;
      }

      if (this.roofShakeTimer > 0) {
        this.roofShakeTimer = Math.max(0, this.roofShakeTimer - safeDt);
        const amp = (this.roofShakeTimer / 0.28) * 0.1;
        this.roofPanelGroup.position.set(
          (Math.random() - 0.5) * amp,
          (Math.random() - 0.5) * amp,
          (Math.random() - 0.5) * amp
        );
      } else {
        this.roofPanelGroup.position.set(0, 0, 0);
      }
    }
  }

  private updateBrickParticles(safeDt: number): void {
    for (let i = 0; i < this.brickParticles.length; i++) {
      const p = this.brickParticles[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      p.vel.y -= 17.5 * safeDt;
      p.mesh.position.addScaledVector(p.vel, safeDt);
      p.mesh.rotation.x += p.rotVel.x * safeDt;
      p.mesh.rotation.y += p.rotVel.y * safeDt;
      p.mesh.rotation.z += p.rotVel.z * safeDt;

      if (p.mesh.position.y < 0.09) {
        p.mesh.position.y = 0.09;
        p.vel.y = Math.abs(p.vel.y) * 0.34;
        p.vel.x *= 0.68;
        p.vel.z *= 0.68;
        p.rotVel.multiplyScalar(0.65);
      }

      const lifeLeft = 1 - p.age / p.maxAge;
      if (lifeLeft < 0.25) {
        p.mesh.scale.setScalar(Math.max(0.01, lifeLeft * 4));
      }
    }
  }

  public update(dt: number, playerPos: THREE.Vector3): void {
    const safeDt = Math.min(dt, 0.05);
    this.elapsedTime += safeDt;
    this.updatedFromGameLoop = true;

    if (this.pendingRoofDamage > 0 && !this.roofDestroyed) {
      const dmg = this.pendingRoofDamage;
      this.pendingRoofDamage = 0;
      this.damageJailRoof(dmg);
    }

    // 1. Animate dangling golden keyring bob & glow
    if (this.keyringGroup.visible) {
      const bob = Math.sin(this.elapsedTime * 3.8) * 0.065;
      const sway = Math.sin(this.elapsedTime * 2.4) * 0.16;
      this.keyringGroup.position.y = 1.42 + bob;
      this.keyringGroup.rotation.z = sway;
      this.keyringGroup.rotation.y = this.elapsedTime * 1.6;

      const pulse = 0.5 + 0.5 * Math.sin(this.elapsedTime * 6.0);
      this.keyGlowMat.emissiveIntensity = 0.65 + pulse * 0.75;
      this.keyHaloMat.opacity = 0.25 + pulse * 0.45;
      const haloScale = 0.92 + pulse * 0.34;
      this.keyHaloMesh.scale.setScalar(haloScale);
    }

    // 2. Smoothly swing iron bars door wide open when unlocked
    if (this.doorUnlocked && this.doorOpenProgress < 1) {
      this.doorOpenProgress = Math.min(1, this.doorOpenProgress + safeDt * 2.8);
      const easeOut = 1 - Math.pow(1 - this.doorOpenProgress, 3);
      this.doorPivot.rotation.y = easeOut * Math.PI * 0.64;
    }

    // 3. Pulse glowing air vent frame & animate popped grate clatter
    if (!this.ventPopped) {
      const vPulse = 0.5 + 0.5 * Math.sin(this.elapsedTime * 5.2);
      this.ventFrameGlowMat.emissiveIntensity = 0.55 + vPulse * 0.9;
    } else {
      this.ventFrameGlowMat.emissiveIntensity = 0.2;
      if (this.ventAnimating) {
        this.ventAnimAge += safeDt;
        this.ventVel.y -= 15.5 * safeDt;
        this.ventGratePivot.position.addScaledVector(this.ventVel, safeDt);
        this.ventGratePivot.rotation.x += this.ventRotVel.x * safeDt;
        this.ventGratePivot.rotation.y += this.ventRotVel.y * safeDt;
        this.ventGratePivot.rotation.z += this.ventRotVel.z * safeDt;

        if (this.ventGratePivot.position.y <= 0.14) {
          this.ventGratePivot.position.y = 0.14;
          if (Math.abs(this.ventVel.y) > 0.9) {
            this.ventVel.y = -this.ventVel.y * 0.32;
            this.ventVel.x *= 0.6;
            this.ventVel.z *= 0.6;
            this.ventRotVel.multiplyScalar(0.5);
          } else {
            this.ventAnimating = false;
            this.ventGratePivot.rotation.set(Math.PI * 0.5, 0, 0.35);
          }
        }
        if (this.ventAnimAge > 3.0) {
          this.ventAnimating = false;
        }
      }
    }

    // 4. Pulse cracked brick wall glow & shake on impact
    if (!this.wallShattered) {
      const damageBoost = (MAX_WALL_HITS - this.wallHitsLeft) * 0.45;
      const cPulse = 0.5 + 0.5 * Math.sin(this.elapsedTime * (4.5 + damageBoost * 4));
      this.crackGlowMat.emissiveIntensity = 0.55 + damageBoost + cPulse * 0.85;

      if (this.wallShakeTimer > 0) {
        this.wallShakeTimer = Math.max(0, this.wallShakeTimer - safeDt);
        const amp = (this.wallShakeTimer / 0.28) * 0.08;
        this.brickPanelGroup.position.set(
          (Math.random() - 0.5) * amp,
          (Math.random() - 0.5) * amp,
          (Math.random() - 0.5) * amp
        );
      } else {
        this.brickPanelGroup.position.set(0, 0, 0);
      }
    }

    // 5. Update destructible roof shake/cracks & brick debris particles
    this.updateRoofEffects(safeDt);
    this.updateBrickParticles(safeDt);

    // 6. Detect if the player exited cellBounds by any means (including out the shattered roof!)
    // Intact walls remain solid physical bodies in the world even after escaping.
    const margin = 0.75;
    const isOutsideBounds =
      playerPos.x < this.bounds.minX - margin ||
      playerPos.x > this.bounds.maxX + margin ||
      playerPos.z < this.bounds.minZ - margin ||
      playerPos.z > this.bounds.maxZ + margin;
    const escapedOutRoof = this.roofDestroyed && playerPos.y > ROOF_Y + 0.15;

    if (this.isJailed && (isOutsideBounds || escapedOutRoof)) {
      this.isJailed = false;
      this.callbacks.onEscapedJail?.(escapedOutRoof || this.roofDestroyed ? 'wall' : 'keys');
    }
  }
}

/**
 * Radio-called Orbital Bin Truck Sky-Drop:
 * Marks a pulsing target ring on the ground, teleports the Bin Truck high overhead
 * plunging down, and blasts & crushes every nearby dynamic body on touchdown!
 */
export class RadioSkyDropController {
  private readonly scene: THREE.Scene;
  private readonly world: CANNON.World;
  private readonly callbacks: SkyDropCallbacks;

  private cooldown = 0;
  private dropping = false;
  private dropElapsed = 0;
  private readonly targetPos = new THREE.Vector3();

  // Pulsing Orbital Drop Target Ring + Crosshair + Sky Beacon
  private readonly targetGroup = new THREE.Group();
  private readonly outerRingMesh: THREE.Mesh;
  private readonly innerRingMesh: THREE.Mesh;
  private readonly crosshairGroup = new THREE.Group();
  private readonly beaconMesh: THREE.Mesh;
  private readonly outerRingMat: THREE.MeshBasicMaterial;
  private readonly innerRingMat: THREE.MeshBasicMaterial;
  private readonly crosshairMat: THREE.MeshBasicMaterial;
  private readonly beaconMat: THREE.MeshBasicMaterial;

  // Expanding touchdown shockwave ring + dust puffs
  private readonly shockRingMesh: THREE.Mesh;
  private readonly shockRingMat: THREE.MeshBasicMaterial;
  private shockActive = false;
  private shockAge = 0;
  private readonly shockDuration = 0.78;
  private readonly dustPuffs: ShockDustPuff[] = [];

  constructor(scene: THREE.Scene, world: CANNON.World, callbacks?: SkyDropCallbacks) {
    this.scene = scene;
    this.world = world;
    this.callbacks = callbacks ?? {};

    // Target reticle meshes
    this.outerRingMat = new THREE.MeshBasicMaterial({
      color: 0xff2222,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.innerRingMat = new THREE.MeshBasicMaterial({
      color: 0xffdd22,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.crosshairMat = new THREE.MeshBasicMaterial({
      color: 0xffe600,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.beaconMat = new THREE.MeshBasicMaterial({
      color: 0xff4422,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.outerRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 5.2, 32),
      this.outerRingMat
    );
    this.outerRingMesh.rotation.x = -Math.PI * 0.5;
    this.targetGroup.add(this.outerRingMesh);

    this.innerRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(1.9, 2.55, 28),
      this.innerRingMat
    );
    this.innerRingMesh.rotation.x = -Math.PI * 0.5;
    this.innerRingMesh.position.y = 0.02;
    this.targetGroup.add(this.innerRingMesh);

    // Crosshair bars + bullseye
    const barGeo = new THREE.PlaneGeometry(0.42, 3.6);
    const barAngles = [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5];
    for (const angle of barAngles) {
      const bar = new THREE.Mesh(barGeo, this.crosshairMat);
      bar.rotation.x = -Math.PI * 0.5;
      bar.rotation.z = angle;
      const dist = 3.2;
      bar.position.set(Math.sin(angle) * dist, 0.03, Math.cos(angle) * dist);
      this.crosshairGroup.add(bar);
    }
    const bullseye = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 16),
      this.outerRingMat
    );
    bullseye.rotation.x = -Math.PI * 0.5;
    bullseye.position.y = 0.03;
    this.crosshairGroup.add(bullseye);
    this.targetGroup.add(this.crosshairGroup);

    // Vertical orbital beacon cylinder
    this.beaconMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 2.2, 36, 16, 1, true),
      this.beaconMat
    );
    this.beaconMesh.position.y = 18;
    this.targetGroup.add(this.beaconMesh);

    this.targetGroup.visible = false;
    this.scene.add(this.targetGroup);

    // Expanding impact shockwave ring
    this.shockRingMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.shockRingMesh = new THREE.Mesh(
      new THREE.RingGeometry(0.85, 1.35, 32),
      this.shockRingMat
    );
    this.shockRingMesh.rotation.x = -Math.PI * 0.5;
    this.shockRingMesh.visible = false;
    this.scene.add(this.shockRingMesh);

    // Pooled dust cloud puffs for touchdown
    const puffGeo = new THREE.IcosahedronGeometry(0.75, 0);
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? 0xf4a261 : 0xd9cfc1,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(puffGeo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.dustPuffs.push({
        mesh,
        mat,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.9,
        startScale: 0.6,
        endScale: 3.2,
        active: false,
      });
    }
  }

  public triggerDrop(
    targetPos: THREE.Vector3,
    truckBody: CANNON.Body,
    yaw: number
  ): boolean {
    if (this.cooldown > 0 || this.dropping) return false;

    this.cooldown = SKY_DROP_COOLDOWN;
    this.dropping = true;
    this.dropElapsed = 0;
    this.targetPos.set(targetPos.x, 0, targetPos.z);

    // Position pulsing target ring + crosshair on the ground
    this.targetGroup.position.set(targetPos.x, 0.09, targetPos.z);
    this.targetGroup.visible = true;

    // Teleport truck directly overhead plunging downward, upright at yaw
    truckBody.position.set(targetPos.x, SKY_DROP_HEIGHT, targetPos.z);
    truckBody.velocity.set(0, SKY_DROP_INITIAL_VY, 0);
    truckBody.angularVelocity.set(0, 0, 0);
    truckBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
    truckBody.wakeUp();

    this.callbacks.onDropCalled?.(this.targetPos.clone());
    return true;
  }

  private triggerImpactEffectsAndBlast(truckBody: CANNON.Body): void {
    this.dropping = false;
    this.targetGroup.visible = false;

    const impactPos = new THREE.Vector3(
      truckBody.position.x,
      Math.max(0.1, truckBody.position.y - 0.8),
      truckBody.position.z
    );

    // Expanding ground shockwave ring
    this.shockActive = true;
    this.shockAge = 0;
    this.shockRingMesh.position.set(impactPos.x, 0.14, impactPos.z);
    this.shockRingMesh.scale.setScalar(1.0);
    this.shockRingMat.opacity = 0.95;
    this.shockRingMesh.visible = true;

    // Burst dust puffs radially
    for (let i = 0; i < this.dustPuffs.length; i++) {
      const puff = this.dustPuffs[i];
      const angle = (i / this.dustPuffs.length) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const spd = 7.5 + Math.random() * 7.5;
      puff.active = true;
      puff.age = 0;
      puff.maxAge = 0.65 + Math.random() * 0.45;
      puff.startScale = 0.6 + Math.random() * 0.45;
      puff.endScale = 2.6 + Math.random() * 1.4;
      puff.mesh.visible = true;
      puff.mesh.position.set(
        impactPos.x + Math.cos(angle) * 1.8,
        0.5 + Math.random() * 0.6,
        impactPos.z + Math.sin(angle) * 1.8
      );
      puff.mesh.scale.setScalar(puff.startScale);
      puff.mat.opacity = 0.82;
      puff.vel.set(Math.cos(angle) * spd, 2.5 + Math.random() * 4.5, Math.sin(angle) * spd);
    }

    // Blast & crush EVERY dynamic body within 11.5m XZ outward and skyward!
    let crushedCount = 0;
    const bodies = this.world.bodies;
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      if (body === truckBody) continue;
      if (body.mass <= 0 || body.type !== CANNON.Body.DYNAMIC) continue;

      const dx = body.position.x - impactPos.x;
      const dz = body.position.z - impactPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > SKY_DROP_BLAST_RADIUS) continue;

      let nx: number;
      let nz: number;
      if (dist > 0.05) {
        nx = dx / dist;
        nz = dz / dist;
      } else {
        const a = (i * 2.39996) % (Math.PI * 2);
        nx = Math.cos(a);
        nz = Math.sin(a);
      }

      const proximity = 1 - dist / SKY_DROP_BLAST_RADIUS;
      const totalSpeed = 14.0 + proximity * 8.0; // 14..22 m/s
      const horizSpeed = totalSpeed * 0.74;
      const upSpeed = totalSpeed * 0.68;

      body.wakeUp();
      body.velocity.set(
        nx * horizSpeed,
        Math.max(body.velocity.y, 0) + upSpeed,
        nz * horizSpeed
      );
      body.angularVelocity.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
      crushedCount++;
    }

    this.callbacks.onDropImpact?.(impactPos, crushedCount);
  }

  public update(dt: number, truckBody: CANNON.Body): void {
    const safeDt = Math.min(dt, 0.05);

    if (this.cooldown > 0) {
      this.cooldown = Math.max(0, this.cooldown - safeDt);
    }

    if (this.dropping) {
      this.dropElapsed += safeDt;

      // Rapid warning ring pulse & spinning crosshair as the truck plummets
      const flash = 0.5 + 0.5 * Math.sin(this.dropElapsed * 24.0);
      const outerScale = 0.9 + flash * 0.22;
      const innerScale = 1.15 - flash * 0.25;
      this.outerRingMesh.scale.setScalar(outerScale);
      this.innerRingMesh.scale.setScalar(innerScale);
      this.crosshairGroup.rotation.y += safeDt * 4.2;

      this.outerRingMat.opacity = 0.55 + flash * 0.42;
      this.innerRingMat.opacity = 0.5 + (1 - flash) * 0.45;
      this.beaconMat.opacity = 0.14 + flash * 0.24;

      const heightRatio = THREE.MathUtils.clamp(truckBody.position.y / SKY_DROP_HEIGHT, 0.15, 1.0);
      this.beaconMesh.scale.set(heightRatio, 1, heightRatio);

      const landedOnGround = truckBody.position.y <= SKY_DROP_IMPACT_Y;
      const stoppedOnRoof =
        this.dropElapsed > 1.6 && Math.abs(truckBody.velocity.y) < 0.85;
      const timedOut = this.dropElapsed > 4.2;

      if (landedOnGround || stoppedOnRoof || timedOut) {
        this.triggerImpactEffectsAndBlast(truckBody);
      }
    }

    // Update touchdown shockwave ring
    if (this.shockActive) {
      this.shockAge += safeDt;
      const t = this.shockAge / this.shockDuration;
      if (t >= 1) {
        this.shockActive = false;
        this.shockRingMesh.visible = false;
      } else {
        const easeOut = 1 - Math.pow(1 - t, 3);
        const radiusScale = 1.0 + easeOut * (SKY_DROP_BLAST_RADIUS / 1.1);
        this.shockRingMesh.scale.setScalar(radiusScale);
        this.shockRingMat.opacity = (1 - t) * 0.92;
      }
    }

    // Update radial dust puffs
    for (let i = 0; i < this.dustPuffs.length; i++) {
      const puff = this.dustPuffs[i];
      if (!puff.active) continue;
      puff.age += safeDt;
      const t = puff.age / puff.maxAge;
      if (t >= 1) {
        puff.active = false;
        puff.mesh.visible = false;
        continue;
      }
      puff.vel.multiplyScalar(Math.max(0, 1 - safeDt * 2.4));
      puff.vel.y += 0.6 * safeDt;
      puff.mesh.position.addScaledVector(puff.vel, safeDt);
      const scale = THREE.MathUtils.lerp(puff.startScale, puff.endScale, t);
      puff.mesh.scale.setScalar(scale);
      puff.mat.opacity = (1 - t) * 0.78;
    }
  }

  public getCooldown(): number {
    return this.cooldown;
  }

  public isDropping(): boolean {
    return this.dropping;
  }
}
