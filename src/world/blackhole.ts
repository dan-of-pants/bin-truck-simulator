import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  COLLISION_GROUPS,
  type GrabbableEntity,
  type TruckVisualRig,
} from '../types';

export interface BlackHoleCallbacks {
  onTruckSwallowed?: () => void;
  onEntityAbsorbed?: (entity: GrabbableEntity) => void;
  onEjected?: (worldPos: THREE.Vector3) => void;
  onPlayerSuckedIn?: (worldPos: THREE.Vector3) => void;
}

interface OrbitingMote {
  mesh: THREE.Mesh;
  radius: number;
  speed: number;
  angle: number;
  tiltX: number;
  tiltZ: number;
  verticalAmp: number;
  verticalPhase: number;
}

interface SingularityVisual {
  root: THREE.Group;
  eventHorizon: THREE.Mesh;
  accretionDisk: THREE.Mesh;
  plasmaRing: THREE.Mesh;
  motes: OrbitingMote[];
}

interface HopperBlackHoleState {
  visual: SingularityVisual;
  countdown: number;
  swallowing: boolean;
  swallowTimer: number;
  age: number;
}

interface LooseBlackHoleState {
  visual: SingularityVisual;
  reachRing: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  launchAge: number;
  settled: boolean;
  hoverBaseY: number;
  hoverPhase: number;
  currentScale: number;
  targetScale: number;
  pullRadius: number;
  absorbRadius: number;
  age: number;
}

const HOPPER_LOCAL_POS = new THREE.Vector3(0, 2.05, 1.05);
const HOPPER_COUNTDOWN_SECONDS = 10.5;
const EJECT_SETTLE_DURATION = 1.2;
const LOOSE_HOVER_Y = 2.1;
const INITIAL_PULL_RADIUS = 26.0;
const MAX_PULL_RADIUS = 66.0;
const INITIAL_ABSORB_RADIUS = 2.4;
const MAX_ABSORB_RADIUS = 6.5;
const MAX_LOOSE_SCALE = 3.6;
const HUM_MAX_RANGE = 36.0;
const MOTE_COUNT = 12;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export class BlackHoleManager {
  private readonly scene: THREE.Scene;
  private readonly truckRig: TruckVisualRig;
  private readonly callbacks: BlackHoleCallbacks;

  private hopperHole: HopperBlackHoleState | null = null;
  private readonly looseHoles: LooseBlackHoleState[] = [];
  private readonly absorbedIds = new Set<string>();
  private readonly pulledEntities = new Set<GrabbableEntity>();
  private readonly lastTruckPos = new THREE.Vector3();
  private playerSuckCooldown = 0;

  // Shared geometries & materials for efficient spawning of multiple singularities
  private readonly horizonGeo: THREE.SphereGeometry;
  private readonly horizonMat: THREE.MeshBasicMaterial;
  private readonly accretionGeo: THREE.RingGeometry;
  private readonly accretionMat: THREE.MeshBasicMaterial;
  private readonly plasmaGeo: THREE.RingGeometry;
  private readonly plasmaMat: THREE.MeshBasicMaterial;
  private readonly reachRingGeo: THREE.RingGeometry;
  private readonly reachRingMat: THREE.MeshBasicMaterial;
  private readonly moteGeo: THREE.OctahedronGeometry;
  private readonly moteMats: THREE.MeshBasicMaterial[];

  // Reusable scratch math objects
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    _world: CANNON.World,
    truckRig: TruckVisualRig,
    callbacks: BlackHoleCallbacks = {},
  ) {
    this.scene = scene;
    this.truckRig = truckRig;
    this.callbacks = callbacks;

    // 1. Pitch-black event horizon
    this.horizonGeo = new THREE.SphereGeometry(0.65, 16, 12);
    this.horizonMat = new THREE.MeshBasicMaterial({ color: 0x05020a });

    // 2. Tilted spinning glowing violet-to-orange accretion disk with radial vertex colors
    this.accretionGeo = this.buildAccretionDiskGeometry();
    this.accretionMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // 3. Secondary tilted plasma ring
    this.plasmaGeo = new THREE.RingGeometry(0.84, 1.52, 24);
    this.plasmaMat = new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // 3b. Soft pulsing outer gravitational reach ring / halo (unit radius, scales with pullRadius)
    this.reachRingGeo = this.buildReachRingGeometry();
    this.reachRingMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // 4. Orbiting spark/debris motes
    this.moteGeo = new THREE.OctahedronGeometry(0.075, 0);
    this.moteMats = [
      new THREE.MeshBasicMaterial({ color: 0xfb923c }), // fiery orange
      new THREE.MeshBasicMaterial({ color: 0xc084fc }), // electric violet
      new THREE.MeshBasicMaterial({ color: 0xfef08a }), // hot core yellow
      new THREE.MeshBasicMaterial({ color: 0xe879f9 }), // magenta plasma
    ];
  }

  private buildAccretionDiskGeometry(): THREE.RingGeometry {
    const innerR = 0.75;
    const outerR = 1.85;
    const geo = new THREE.RingGeometry(innerR, outerR, 24, 3);
    const pos = geo.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);

    const innerHot = new THREE.Color(0xff922b); // glowing orange inner plasma
    const midMagenta = new THREE.Color(0xd946ef); // vivid magenta-violet transition
    const outerViolet = new THREE.Color(0x6d28d9); // deep glowing violet rim
    const tmpCol = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const r = Math.hypot(x, y);
      const t = clamp((r - innerR) / (outerR - innerR), 0, 1);
      const angle = Math.atan2(y, x);
      const swirlVariation = 0.08 * Math.sin(angle * 3 + t * 5);
      const mixT = clamp(t + swirlVariation, 0, 1);

      if (mixT < 0.45) {
        tmpCol.copy(innerHot).lerp(midMagenta, mixT / 0.45);
      } else {
        tmpCol.copy(midMagenta).lerp(outerViolet, (mixT - 0.45) / 0.55);
      }

      colors[i * 3] = tmpCol.r;
      colors[i * 3 + 1] = tmpCol.g;
      colors[i * 3 + 2] = tmpCol.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  private buildReachRingGeometry(): THREE.RingGeometry {
    const innerR = 0.62;
    const outerR = 1.0;
    const geo = new THREE.RingGeometry(innerR, outerR, 48, 3);
    const pos = geo.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);

    const innerFade = new THREE.Color(0x0b0418);
    const midViolet = new THREE.Color(0x7c3aed);
    const rimGlow = new THREE.Color(0xc084fc);
    const tmpCol = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const r = Math.hypot(x, y);
      const t = clamp((r - innerR) / (outerR - innerR), 0, 1);
      const angle = Math.atan2(y, x);
      const wave = 0.85 + 0.15 * Math.sin(angle * 6);

      if (t < 0.72) {
        tmpCol.copy(innerFade).lerp(midViolet, (t / 0.72) * (t / 0.72));
      } else {
        tmpCol.copy(midViolet).lerp(rimGlow, (t - 0.72) / 0.28);
      }

      colors[i * 3] = tmpCol.r * wave;
      colors[i * 3 + 1] = tmpCol.g * wave;
      colors[i * 3 + 2] = tmpCol.b * wave;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  private createSingularityVisual(): SingularityVisual {
    const root = new THREE.Group();
    root.name = 'miniatureBlackHole';

    const eventHorizon = new THREE.Mesh(this.horizonGeo, this.horizonMat);
    root.add(eventHorizon);

    const accretionDisk = new THREE.Mesh(this.accretionGeo, this.accretionMat);
    accretionDisk.rotation.set(Math.PI * 0.41, 0.12, 0.24);
    root.add(accretionDisk);

    const plasmaRing = new THREE.Mesh(this.plasmaGeo, this.plasmaMat);
    plasmaRing.rotation.set(-Math.PI * 0.32, 0.62, -0.35);
    root.add(plasmaRing);

    const motes: OrbitingMote[] = [];
    for (let i = 0; i < MOTE_COUNT; i++) {
      const mesh = new THREE.Mesh(
        this.moteGeo,
        this.moteMats[i % this.moteMats.length],
      );
      const scale = 0.65 + (i % 4) * 0.22;
      mesh.scale.setScalar(scale);
      root.add(mesh);

      motes.push({
        mesh,
        radius: 0.92 + (i / MOTE_COUNT) * 1.15,
        speed: (2.6 + (i % 5) * 0.75) * (i % 2 === 0 ? 1 : -1),
        angle: (i / MOTE_COUNT) * Math.PI * 2,
        tiltX: ((i % 3) - 1) * 0.45,
        tiltZ: (((i + 1) % 3) - 1) * 0.4,
        verticalAmp: 0.14 + (i % 4) * 0.08,
        verticalPhase: i * 1.1,
      });
    }

    return {
      root,
      eventHorizon,
      accretionDisk,
      plasmaRing,
      motes,
    };
  }

  private animateSingularityVisual(
    visual: SingularityVisual,
    dt: number,
    spinBoost: number,
    age: number,
  ): void {
    visual.accretionDisk.rotation.z += dt * (3.6 + spinBoost * 5.2);
    visual.plasmaRing.rotation.z -= dt * (2.8 + spinBoost * 4.4);
    visual.plasmaRing.rotation.y += dt * (1.2 + spinBoost * 2.0);

    for (let i = 0; i < visual.motes.length; i++) {
      const m = visual.motes[i];
      m.angle += dt * m.speed * (1 + spinBoost * 1.4);
      const r = m.radius * (0.9 + 0.1 * Math.sin(age * 4 + m.verticalPhase));
      const cx = Math.cos(m.angle) * r;
      const cz = Math.sin(m.angle) * r;
      const cy =
        Math.sin(m.angle * 1.5 + m.verticalPhase) * m.verticalAmp +
        cx * m.tiltX * 0.35 +
        cz * m.tiltZ * 0.35;

      m.mesh.position.set(cx, cy, cz);
      m.mesh.rotation.x += dt * 4.5;
      m.mesh.rotation.y += dt * 5.2;
    }
  }

  public spawnInHopper(): void {
    // Do not overlap if a black hole is already active in the hopper
    if (this.hopperHole !== null && !this.hopperHole.swallowing) {
      return;
    }

    if (this.hopperHole !== null) {
      this.hopperHole.visual.root.removeFromParent();
      this.hopperHole = null;
    }

    const visual = this.createSingularityVisual();
    visual.root.position.copy(HOPPER_LOCAL_POS);
    visual.root.scale.setScalar(0.5);
    this.truckRig.bodyGroup.add(visual.root);

    this.hopperHole = {
      visual,
      countdown: HOPPER_COUNTDOWN_SECONDS,
      swallowing: false,
      swallowTimer: 0,
      age: 0,
    };
  }

  public isInHopper(): boolean {
    return this.hopperHole !== null && !this.hopperHole.swallowing;
  }

  public getHopperCountdown(): number {
    if (this.hopperHole === null || this.hopperHole.swallowing) {
      return 0;
    }
    return Math.max(0, this.hopperHole.countdown);
  }

  public ejectFromHopper(
    truckWorldPos: THREE.Vector3,
    truckQuat: THREE.Quaternion,
  ): boolean {
    if (this.hopperHole === null || this.hopperHole.swallowing) {
      return false;
    }

    const visual = this.hopperHole.visual;
    this.hopperHole = null;

    // Detach from truck hopper and place into world scene
    visual.root.removeFromParent();
    this.scene.add(visual.root);

    const worldSpawnPos = this.tmpVecA
      .copy(HOPPER_LOCAL_POS)
      .applyQuaternion(truckQuat)
      .add(truckWorldPos)
      .clone();

    visual.root.position.copy(worldSpawnPos);
    visual.root.rotation.set(0, 0, 0);
    visual.root.scale.setScalar(1.0);

    // Launch backward (+Z in truck local frame) & upward in a dramatic arc
    const rearDir = this.tmpVecB.set(0, 0, 1).applyQuaternion(truckQuat).normalize();
    const launchVel = new THREE.Vector3(
      rearDir.x * 13.5,
      6.4,
      rearDir.z * 13.5,
    );

    const reachRing = new THREE.Mesh(this.reachRingGeo, this.reachRingMat);
    reachRing.rotation.x = -Math.PI / 2;
    reachRing.position.set(worldSpawnPos.x, 0.14, worldSpawnPos.z);
    reachRing.scale.setScalar(INITIAL_PULL_RADIUS);
    reachRing.castShadow = false;
    reachRing.receiveShadow = false;
    this.scene.add(reachRing);

    this.looseHoles.push({
      visual,
      reachRing,
      pos: worldSpawnPos.clone(),
      vel: launchVel,
      launchAge: 0,
      settled: false,
      hoverBaseY: LOOSE_HOVER_Y,
      hoverPhase: Math.random() * Math.PI * 2,
      currentScale: 1.0,
      targetScale: 1.05,
      pullRadius: INITIAL_PULL_RADIUS,
      absorbRadius: INITIAL_ABSORB_RADIUS,
      age: 0,
    });

    this.callbacks.onEjected?.(worldSpawnPos.clone());
    return true;
  }

  /**
   * Spawns a loose world-devouring Black Hole directly at `worldPos`
   * (used by Sector 51's Experimental Black Hole Generator!).
   */
  public spawnLooseAt(worldPos: THREE.Vector3): void {
    const visual = this.createSingularityVisual();
    const spawnPos = new THREE.Vector3(worldPos.x, Math.max(LOOSE_HOVER_Y, worldPos.y + 1.4), worldPos.z);
    visual.root.position.copy(spawnPos);
    visual.root.scale.setScalar(1.25);
    this.scene.add(visual.root);

    const reachRing = new THREE.Mesh(this.reachRingGeo, this.reachRingMat);
    reachRing.rotation.x = -Math.PI / 2;
    reachRing.position.set(spawnPos.x, 0.14, spawnPos.z);
    reachRing.scale.setScalar(INITIAL_PULL_RADIUS * 1.35);
    reachRing.castShadow = false;
    reachRing.receiveShadow = false;
    this.scene.add(reachRing);

    this.looseHoles.push({
      visual,
      reachRing,
      pos: spawnPos.clone(),
      vel: new THREE.Vector3(0, 0, 0),
      launchAge: 2.0,
      settled: true,
      hoverBaseY: Math.max(LOOSE_HOVER_Y, worldPos.y + 1.6),
      hoverPhase: Math.random() * Math.PI * 2,
      currentScale: 1.25,
      targetScale: 1.35,
      pullRadius: INITIAL_PULL_RADIUS * 1.35,
      absorbRadius: INITIAL_ABSORB_RADIUS * 1.15,
      age: 0,
    });

    this.callbacks.onEjected?.(spawnPos.clone());
  }

  public hasActiveLooseHole(): boolean {
    return this.looseHoles.length > 0;
  }

  public getActiveHoles(): Array<{ pos: THREE.Vector3; pullRadius: number; absorbRadius: number }> {
    return this.looseHoles.map((hole) => ({
      pos: hole.pos,
      pullRadius: hole.pullRadius,
      absorbRadius: hole.absorbRadius,
    }));
  }

  public getClosestPosition(refPos?: THREE.Vector3): { x: number; z: number; radius: number } | null {
    if (this.looseHoles.length === 0) {
      return null;
    }

    const ref = refPos ?? this.lastTruckPos;
    let closest = this.looseHoles[0];
    let bestDistSq = Infinity;

    for (let i = 0; i < this.looseHoles.length; i++) {
      const hole = this.looseHoles[i];
      const dx = hole.pos.x - ref.x;
      const dz = hole.pos.z - ref.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        closest = hole;
      }
    }

    return { x: closest.pos.x, z: closest.pos.z, radius: closest.pullRadius };
  }

  public getHumIntensity(listenerPos: THREE.Vector3): number {
    let intensity = 0;

    if (this.hopperHole !== null) {
      if (this.hopperHole.swallowing) {
        intensity = 1.0;
      } else {
        const urgency = clamp(
          1 - this.hopperHole.countdown / HOPPER_COUNTDOWN_SECONDS,
          0,
          1,
        );
        intensity = Math.max(intensity, 0.55 + urgency * 0.45);
      }
    }

    for (let i = 0; i < this.looseHoles.length; i++) {
      const hole = this.looseHoles[i];
      const dist = listenerPos.distanceTo(hole.pos);
      const humRange = Math.max(HUM_MAX_RANGE, hole.pullRadius * 1.15);
      if (dist < humRange) {
        const prox = 1 - dist / humRange;
        const holeHum = Math.pow(prox, 1.55) * (0.85 + 0.15 * (hole.currentScale / MAX_LOOSE_SCALE));
        intensity = Math.max(intensity, holeHum);
      }
    }

    return clamp(intensity, 0, 1);
  }

  public clearAll(): void {
    if (this.hopperHole !== null) {
      this.hopperHole.visual.root.removeFromParent();
      this.hopperHole = null;
    }
    for (let i = 0; i < this.looseHoles.length; i++) {
      this.looseHoles[i].visual.root.removeFromParent();
      this.looseHoles[i].reachRing.removeFromParent();
    }
    this.looseHoles.length = 0;
    this.absorbedIds.clear();
    for (const entity of this.pulledEntities) {
      entity.mesh.userData.blackHolePulled = false;
    }
    this.pulledEntities.clear();
    this.playerSuckCooldown = 0;
  }

  public update(
    dt: number,
    truckBody: CANNON.Body,
    grabbables: GrabbableEntity[],
    isTruckBoosting = false,
    onFootBody?: CANNON.Body | null,
  ): void {
    const stepDt = clamp(dt, 0.0005, 0.05);
    if (this.playerSuckCooldown > 0) {
      this.playerSuckCooldown = Math.max(0, this.playerSuckCooldown - stepDt);
    }
    this.lastTruckPos.set(
      truckBody.position.x,
      truckBody.position.y,
      truckBody.position.z,
    );

    // Clear previous frame's pull flags before re-evaluating all active singularities
    for (const entity of this.pulledEntities) {
      if (!this.absorbedIds.has(entity.id)) {
        entity.mesh.userData.blackHolePulled = false;
      }
    }
    this.pulledEntities.clear();

    // Phase 1: Update black hole inside the truck hopper
    if (this.hopperHole !== null) {
      this.updateHopperHole(stepDt);
    }

    // Phase 2: Update all loose black holes hovering in the neighbourhood
    for (let i = 0; i < this.looseHoles.length; i++) {
      this.updateLooseHole(
        this.looseHoles[i],
        stepDt,
        truckBody,
        grabbables,
        isTruckBoosting,
        onFootBody ?? null,
      );
    }
  }

  private updateHopperHole(dt: number): void {
    const hole = this.hopperHole;
    if (hole === null) return;

    hole.age += dt;

    if (hole.swallowing) {
      hole.swallowTimer += dt;
      const expandT = clamp(hole.swallowTimer / 0.85, 0, 1);
      const scale = 1.35 + expandT * expandT * 5.2;
      hole.visual.root.scale.setScalar(scale);
      hole.visual.root.position.set(
        HOPPER_LOCAL_POS.x + (Math.random() - 0.5) * 0.18,
        HOPPER_LOCAL_POS.y + (Math.random() - 0.5) * 0.18,
        HOPPER_LOCAL_POS.z + (Math.random() - 0.5) * 0.18,
      );
      this.animateSingularityVisual(hole.visual, dt, 2.5, hole.age);

      if (hole.swallowTimer >= 1.2) {
        hole.visual.root.removeFromParent();
        this.hopperHole = null;
      }
      return;
    }

    hole.countdown = Math.max(0, hole.countdown - dt);
    const urgency = clamp(1 - hole.countdown / HOPPER_COUNTDOWN_SECONDS, 0, 1);

    // Pulse larger & shake more violently as countdown approaches 0
    const pulseFreq = 7 + urgency * 18;
    const pulseAmp = 0.06 + urgency * 0.16;
    const baseScale = 0.55 + urgency * 0.72 + Math.sin(hole.age * pulseFreq) * pulseAmp;
    hole.visual.root.scale.setScalar(Math.max(0.35, baseScale));

    const shakeAmp = 0.02 + urgency * urgency * 0.28;
    hole.visual.root.position.set(
      HOPPER_LOCAL_POS.x + (Math.random() - 0.5) * 2 * shakeAmp,
      HOPPER_LOCAL_POS.y + (Math.random() - 0.5) * 2 * shakeAmp,
      HOPPER_LOCAL_POS.z + (Math.random() - 0.5) * 2 * shakeAmp,
    );

    this.animateSingularityVisual(hole.visual, dt, 0.4 + urgency * 1.9, hole.age);

    if (hole.countdown <= 0) {
      hole.swallowing = true;
      hole.swallowTimer = 0;
      hole.visual.root.scale.setScalar(1.65);
      this.callbacks.onTruckSwallowed?.();
    }
  }

  private updateLooseHole(
    hole: LooseBlackHoleState,
    dt: number,
    truckBody: CANNON.Body,
    grabbables: GrabbableEntity[],
    isTruckBoosting: boolean,
    onFootBody: CANNON.Body | null,
  ): void {
    hole.age += dt;
    hole.launchAge += dt;

    // 1. Launch arc deceleration -> ominous hover at ~2.1m above the street
    if (!hole.settled) {
      const t = clamp(hole.launchAge / EJECT_SETTLE_DURATION, 0, 1);
      // Gravity pulls upward arc down gently toward hover height
      hole.vel.y -= 10.5 * dt;
      // Smooth aerodynamic drag slows horizontal motion over ~1.2s
      const drag = Math.exp(-3.1 * dt);
      hole.vel.x *= drag;
      hole.vel.z *= drag;
      hole.vel.y *= Math.exp(-1.8 * dt);

      hole.pos.addScaledVector(hole.vel, dt);

      // Softly steer Y toward target hover altitude as launch finishes
      const hoverBlend = clamp(t * t * 6.0 * dt, 0, 1);
      hole.pos.y = hole.pos.y + (hole.hoverBaseY - hole.pos.y) * hoverBlend;
      if (hole.pos.y < 1.35) {
        hole.pos.y = 1.35;
        if (hole.vel.y < 0) hole.vel.y *= -0.25;
      }

      if (hole.launchAge >= EJECT_SETTLE_DURATION) {
        hole.settled = true;
        hole.vel.set(0, 0, 0);
      }
    } else {
      // Ominous stationary hover with slow vertical float
      const targetY =
        hole.hoverBaseY + Math.sin(hole.age * 2.1 + hole.hoverPhase) * 0.16;
      hole.pos.y += (targetY - hole.pos.y) * Math.min(1, dt * 4);
    }

    // Smooth scale growth + breathing pulse
    hole.currentScale += (hole.targetScale - hole.currentScale) * Math.min(1, dt * 4.5);
    const pulse = 1 + Math.sin(hole.age * 4.6 + hole.hoverPhase) * 0.045;
    hole.visual.root.position.copy(hole.pos);
    hole.visual.root.scale.setScalar(hole.currentScale * pulse);

    // Update pulsing outer gravitational reach halo ring at ground level
    const ringPulse = 1 + Math.sin(hole.age * 3.0 + hole.hoverPhase) * 0.028;
    hole.reachRing.position.set(hole.pos.x, 0.14, hole.pos.z);
    hole.reachRing.scale.setScalar(hole.pullRadius * ringPulse);
    hole.reachRing.rotation.z += dt * 0.35;

    this.animateSingularityVisual(hole.visual, dt, 1.05, hole.age);

    // 2. Persistent neighbourhood vacuum: pull, crush & absorb ALL dynamic GrabbableEntity objects
    const pullRadius = hole.pullRadius;
    const absorbRadius = hole.absorbRadius;
    const crushOuterRadius = absorbRadius * 1.9;
    const hx = hole.pos.x;
    const hy = hole.pos.y;
    const hz = hole.pos.z;

    for (let i = 0; i < grabbables.length; i++) {
      const entity = grabbables[i];
      if (entity.isInHopper || entity.isGrabbed) continue;
      if (this.absorbedIds.has(entity.id)) continue;
      if (!entity.mesh.visible) continue;

      const body = entity.body;
      if (body.position.y < -40) continue;
      if (body.mass <= 0) continue;

      const dx = hx - body.position.x;
      const dy = hy - body.position.y;
      const dz = hz - body.position.z;
      const dist = Math.hypot(dx, dy, dz);

      if (dist >= pullRadius) continue;

      if (dist <= absorbRadius) {
        this.absorbEntity(hole, entity);
        continue;
      }

      body.wakeUp();
      entity.mesh.userData.blackHolePulled = true;
      this.pulledEntities.add(entity);

      const invDist = 1 / Math.max(dist, 0.001);
      const rx = dx * invDist;
      const ry = dy * invDist;
      const rz = dz * invDist;

      // Tangential swirl perpendicular to horizontal radial vector
      const horizDist = Math.hypot(dx, dz);
      const invH = horizDist > 0.01 ? 1 / horizDist : 0;
      const tx = -dz * invH;
      const tz = dx * invH;

      const prox = clamp(1 - dist / pullRadius, 0, 1);
      // Unlock upright NPC angular constraints so scientists/locals/aliens tumble into swirling orbits!
      if (prox > 0.12 && body.angularFactor.x === 0 && body.angularFactor.z === 0) {
        body.angularFactor.set(1, 1, 1);
      }

      const heavyMult = entity.kind === 'vehicle' ? 0.85 : 1.0;
      const radialAccel = (17.5 + prox * prox * 62.0) * heavyMult;
      const swirlAccel = (7.2 + prox * 23.0) * heavyMult;
      const belowHoleFactor = clamp((hy + 0.8 - body.position.y) / 1.8, 0, 1);
      const baseLiftAccel = 9.5 + prox * 21.0;
      const liftAccel = baseLiftAccel * (0.28 + 0.72 * belowHoleFactor);

      const mass = body.mass;
      body.force.x += (rx * radialAccel + tx * swirlAccel) * mass;
      body.force.y += (ry * radialAccel + liftAccel) * mass;
      body.force.z += (rz * radialAccel + tz * swirlAccel) * mass;

      // Direct inward velocity delta overrides ground friction & AI locomotion on lab props/scientists/locals/vehicles
      const velPull = (14.5 + prox * prox * 38.0) * heavyMult;
      const velSwirl = (5.0 + prox * 13.5) * heavyMult;
      const velLift = baseLiftAccel * 0.65 * belowHoleFactor;
      body.velocity.x += (rx * velPull + tx * velSwirl) * dt;
      body.velocity.y += (ry * velPull + velLift) * dt;
      body.velocity.z += (rz * velPull + tz * velSwirl) * dt;

      // Close-range vortex funneling prevents endless orbiting right outside the event horizon
      if (dist < absorbRadius * 2.15) {
        const inwardDamp = Math.exp(-3.2 * dt);
        body.velocity.x = body.velocity.x * inwardDamp + rx * (14.0 + prox * 16.0) * dt;
        body.velocity.y = body.velocity.y * inwardDamp + ry * (14.0 + prox * 16.0) * dt;
        body.velocity.z = body.velocity.z * inwardDamp + rz * (14.0 + prox * 16.0) * dt;
      }

      // Visible crushing / spaghettification as entity approaches the event horizon
      if (dist < crushOuterRadius) {
        let baseScale = entity.mesh.userData.bhBaseScale as THREE.Vector3 | undefined;
        if (!baseScale) {
          baseScale = entity.mesh.scale.clone();
          entity.mesh.userData.bhBaseScale = baseScale;
        }
        const crushT = clamp(
          (dist - absorbRadius) / Math.max(0.05, crushOuterRadius - absorbRadius),
          0,
          1,
        );
        const shrink = 0.18 + crushT * 0.82;
        const stretch = 1 + (1 - crushT) * 0.72;
        const squash = Math.max(0.45, 1 - (1 - crushT) * 0.52);
        entity.mesh.scale.set(
          baseScale.x * shrink * squash,
          baseScale.y * shrink * stretch,
          baseScale.z * shrink * squash,
        );
      }

      // Dramatic vortex tumble spin as entities spiral inward
      const spinGain = (1.8 + prox * 6.5) * dt;
      body.angularVelocity.x = clamp(body.angularVelocity.x + rz * spinGain, -13, 13);
      body.angularVelocity.y = clamp(body.angularVelocity.y + spinGain * 1.4, -13, 13);
      body.angularVelocity.z = clamp(body.angularVelocity.z - rx * spinGain, -13, 13);

      // Keep velocity bounded so objects reliably enter the event horizon instead of tunneling
      const speed = Math.hypot(body.velocity.x, body.velocity.y, body.velocity.z);
      const maxSpeed = 28;
      if (speed > maxSpeed) {
        const s = maxSpeed / speed;
        body.velocity.x *= s;
        body.velocity.y *= s;
        body.velocity.z *= s;
      }
    }

    // 3. Dramatic but boost-escapable gravitational tug on the player's truck
    // Gently ramp in over the first ~1.35s after ejection so the player isn't immediately yanked back
    const ejectRamp = clamp((hole.launchAge - 0.35) / 1.0, 0, 1);
    const truckPullRadius = Math.min(30, pullRadius * 0.65);
    if (ejectRamp > 0 && truckBody.mass > 0) {
      const tdx = hx - truckBody.position.x;
      const tdy = hy - truckBody.position.y;
      const tdz = hz - truckBody.position.z;
      const tDist = Math.hypot(tdx, tdy, tdz);

      if (tDist < truckPullRadius && tDist > 0.2) {
        const invTDist = 1 / tDist;
        const prox = 1 - tDist / truckPullRadius;
        let pullAccel = (1.8 + prox * prox * 10.5) * ejectRamp;
        if (isTruckBoosting) {
          pullAccel *= 0.18;
        }
        const truckMass = truckBody.mass;

        truckBody.wakeUp();
        truckBody.force.x += tdx * invTDist * pullAccel * truckMass;
        truckBody.force.z += tdz * invTDist * pullAccel * truckMass;
        if (!isTruckBoosting && tDist < 7.0) {
          const closeProx = 1 - tDist / 7.0;
          truckBody.force.y += tdy * invTDist * pullAccel * 0.22 * closeProx * truckMass;
        }

        // Clean outward breakaway burst when hitting Turbo Boost so the truck is never trapped
        if (isTruckBoosting) {
          const horizDist = Math.hypot(tdx, tdz);
          const outX = horizDist > 0.05 ? -tdx / horizDist : 0;
          const outZ = horizDist > 0.05 ? -tdz / horizDist : -1;
          const outwardSpeed = truckBody.velocity.x * outX + truckBody.velocity.z * outZ;
          const horizSpeed = Math.hypot(truckBody.velocity.x, truckBody.velocity.z);
          if (tDist < 12 || outwardSpeed > 0.2 || horizSpeed > 1.2) {
            const breakawayAccel = 7.5;
            truckBody.force.x += outX * breakawayAccel * truckMass;
            truckBody.force.z += outZ * breakawayAccel * truckMass;
            if (outwardSpeed < 0) {
              truckBody.velocity.x += outX * breakawayAccel * 0.6 * dt;
              truckBody.velocity.z += outZ * breakawayAccel * 0.6 * dt;
            }
          }
        }
      }
    }

    // 4. Strong radial gravitational pull on the On-Foot Player (must sprint away to escape!)
    const playerRamp = clamp((hole.launchAge - 0.15) / 0.55, 0, 1);
    if (onFootBody && onFootBody.mass > 0 && playerRamp > 0) {
      const pdx = hx - onFootBody.position.x;
      const pdy = hy - onFootBody.position.y;
      const pdz = hz - onFootBody.position.z;
      const pDist = Math.hypot(pdx, pdy, pdz);

      if (pDist < pullRadius) {
        if (pDist <= absorbRadius) {
          // Violently fling player outward & upward if sucked right into the event horizon!
          if (this.playerSuckCooldown <= 0) {
            this.playerSuckCooldown = 1.65;
            const horiz = Math.hypot(pdx, pdz);
            let outX: number;
            let outZ: number;
            if (horiz > 0.08) {
              outX = -pdx / horiz;
              outZ = -pdz / horiz;
            } else {
              const randAngle = Math.random() * Math.PI * 2;
              outX = Math.cos(randAngle);
              outZ = Math.sin(randAngle);
            }
            onFootBody.wakeUp();
            onFootBody.velocity.set(outX * 19.5, 13.5, outZ * 19.5);
            this.callbacks.onPlayerSuckedIn?.(hole.pos.clone());
          }
        } else {
          const invPDist = 1 / Math.max(pDist, 0.05);
          const rx = pdx * invPDist;
          const ry = pdy * invPDist;
          const rz = pdz * invPDist;

          const prox = clamp(1 - pDist / pullRadius, 0, 1);
          // Scales smoothly from 10 m/s^2 at the outer edge up to 38 m/s^2 near the core!
          const pullAccel = (10.0 + prox * prox * 28.0) * playerRamp;

          onFootBody.wakeUp();
          onFootBody.force.x += rx * pullAccel * onFootBody.mass;
          onFootBody.force.z += rz * pullAccel * onFootBody.mass;
          // Direct velocity delta overcomes on-foot ground damping so the player visibly feels pulled!
          onFootBody.velocity.x += rx * pullAccel * 0.72 * dt;
          onFootBody.velocity.z += rz * pullAccel * 0.72 * dt;

          if (prox > 0.32) {
            const liftPull = ry * pullAccel * 0.32 + prox * 4.8;
            onFootBody.force.y += liftPull * onFootBody.mass;
            onFootBody.velocity.y += liftPull * 0.55 * dt;
          }

          const pSpd = Math.hypot(
            onFootBody.velocity.x,
            onFootBody.velocity.y,
            onFootBody.velocity.z,
          );
          if (pSpd > 24) {
            const clampScale = 24 / pSpd;
            onFootBody.velocity.x *= clampScale;
            onFootBody.velocity.y *= clampScale;
            onFootBody.velocity.z *= clampScale;
          }
        }
      }
    }
  }

  private absorbEntity(hole: LooseBlackHoleState, entity: GrabbableEntity): void {
    this.absorbedIds.add(entity.id);
    this.pulledEntities.delete(entity);

    // Permanently crush/hide mesh and park physics body safely underground
    entity.mesh.userData.blackHoleAbsorbed = true;
    entity.mesh.userData.blackHolePulled = false;
    entity.mesh.scale.setScalar(0.01);
    entity.mesh.visible = false;

    entity.isGrabbed = false;
    entity.body.collisionFilterGroup = COLLISION_GROUPS.GRABBED;
    entity.body.collisionFilterMask = 0;
    entity.body.velocity.set(0, 0, 0);
    entity.body.angularVelocity.set(0, 0, 0);
    entity.body.force.set(0, 0, 0);
    entity.body.torque.set(0, 0, 0);
    entity.body.position.set(0, -80, 0);
    entity.body.sleep();

    // Grow visual scale, pull reach, and event horizon on every absorption!
    const isVehicle = entity.kind === 'vehicle';
    hole.pullRadius = Math.min(MAX_PULL_RADIUS, hole.pullRadius + (isVehicle ? 2.2 : 1.5));
    hole.absorbRadius = Math.min(MAX_ABSORB_RADIUS, hole.absorbRadius + (isVehicle ? 0.32 : 0.2));
    hole.targetScale = Math.min(MAX_LOOSE_SCALE, hole.targetScale + (isVehicle ? 0.15 : 0.075));

    this.callbacks.onEntityAbsorbed?.(entity);
  }
}
