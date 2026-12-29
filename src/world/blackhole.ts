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
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  launchAge: number;
  settled: boolean;
  hoverBaseY: number;
  hoverPhase: number;
  currentScale: number;
  targetScale: number;
  age: number;
}

const HOPPER_LOCAL_POS = new THREE.Vector3(0, 2.05, 1.05);
const HOPPER_COUNTDOWN_SECONDS = 6.5;
const EJECT_SETTLE_DURATION = 1.2;
const LOOSE_HOVER_Y = 2.1;
const ENTITY_PULL_RADIUS = 24.0;
const ENTITY_ABSORB_RADIUS = 2.2;
const TRUCK_PULL_RADIUS = 18.0;
const MAX_LOOSE_SCALE = 2.4;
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
  private readonly lastTruckPos = new THREE.Vector3();

  // Shared geometries & materials for efficient spawning of multiple singularities
  private readonly horizonGeo: THREE.SphereGeometry;
  private readonly horizonMat: THREE.MeshBasicMaterial;
  private readonly accretionGeo: THREE.RingGeometry;
  private readonly accretionMat: THREE.MeshBasicMaterial;
  private readonly plasmaGeo: THREE.RingGeometry;
  private readonly plasmaMat: THREE.MeshBasicMaterial;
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

    this.looseHoles.push({
      visual,
      pos: worldSpawnPos.clone(),
      vel: launchVel,
      launchAge: 0,
      settled: false,
      hoverBaseY: LOOSE_HOVER_Y,
      hoverPhase: Math.random() * Math.PI * 2,
      currentScale: 1.0,
      targetScale: 1.05,
      age: 0,
    });

    this.callbacks.onEjected?.(worldSpawnPos.clone());
    return true;
  }

  public hasActiveLooseHole(): boolean {
    return this.looseHoles.length > 0;
  }

  public getClosestPosition(refPos?: THREE.Vector3): { x: number; z: number } | null {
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

    return { x: closest.pos.x, z: closest.pos.z };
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
      if (dist < HUM_MAX_RANGE) {
        const prox = 1 - dist / HUM_MAX_RANGE;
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
    }
    this.looseHoles.length = 0;
    this.absorbedIds.clear();
  }

  public update(
    dt: number,
    truckBody: CANNON.Body,
    grabbables: GrabbableEntity[],
  ): void {
    const stepDt = clamp(dt, 0.0005, 0.05);
    this.lastTruckPos.set(
      truckBody.position.x,
      truckBody.position.y,
      truckBody.position.z,
    );

    // Phase 1: Update black hole inside the truck hopper
    if (this.hopperHole !== null) {
      this.updateHopperHole(stepDt);
    }

    // Phase 2: Update all loose black holes hovering in the neighbourhood
    for (let i = 0; i < this.looseHoles.length; i++) {
      this.updateLooseHole(this.looseHoles[i], stepDt, truckBody, grabbables);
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

    this.animateSingularityVisual(hole.visual, dt, 1.05, hole.age);

    // 2. Persistent neighbourhood vacuum: pull & absorb dynamic GrabbableEntity objects
    const absorbRadius = ENTITY_ABSORB_RADIUS * (0.85 + 0.15 * hole.currentScale);
    const hx = hole.pos.x;
    const hy = hole.pos.y;
    const hz = hole.pos.z;

    for (let i = 0; i < grabbables.length; i++) {
      const entity = grabbables[i];
      if (entity.isInHopper || entity.isGrabbed) continue;
      if (this.absorbedIds.has(entity.id)) continue;

      const body = entity.body;
      if (body.position.y < -40) continue;

      const dx = hx - body.position.x;
      const dy = hy - body.position.y;
      const dz = hz - body.position.z;
      const dist = Math.hypot(dx, dy, dz);

      if (dist > ENTITY_PULL_RADIUS) continue;

      if (dist <= absorbRadius) {
        this.absorbEntity(hole, entity);
        continue;
      }

      if (body.mass <= 0) continue;

      body.wakeUp();

      const invDist = 1 / Math.max(dist, 0.001);
      const rx = dx * invDist;
      const ry = dy * invDist;
      const rz = dz * invDist;

      // Tangential swirl perpendicular to horizontal radial vector
      const horizDist = Math.hypot(dx, dz);
      const invH = horizDist > 0.01 ? 1 / horizDist : 0;
      const tx = -dz * invH;
      const tz = dx * invH;

      const prox = 1 - dist / ENTITY_PULL_RADIUS; // 0 at 24m -> 1 near event horizon
      const heavyMult = entity.kind === 'vehicle' ? 0.68 : 1.0;
      const radialAccel = (8.5 + prox * prox * 42.0) * heavyMult;
      const swirlAccel = (4.5 + prox * 16.0) * heavyMult;
      const liftAccel = (2.8 + prox * 10.5) * heavyMult;

      const mass = body.mass;
      body.force.x += (rx * radialAccel + tx * swirlAccel) * mass;
      body.force.y += (ry * radialAccel + liftAccel) * mass;
      body.force.z += (rz * radialAccel + tz * swirlAccel) * mass;

      // Dramatic vortex tumble spin as entities spiral inward
      const spinGain = (1.5 + prox * 6.0) * dt;
      body.angularVelocity.x = clamp(body.angularVelocity.x + rz * spinGain, -12, 12);
      body.angularVelocity.y = clamp(body.angularVelocity.y + spinGain * 1.4, -12, 12);
      body.angularVelocity.z = clamp(body.angularVelocity.z - rx * spinGain, -12, 12);

      // Keep velocity bounded so objects reliably enter the 2.2m event horizon instead of tunneling
      const speed = Math.hypot(body.velocity.x, body.velocity.y, body.velocity.z);
      const maxSpeed = 24;
      if (speed > maxSpeed) {
        const s = maxSpeed / speed;
        body.velocity.x *= s;
        body.velocity.y *= s;
        body.velocity.z *= s;
      }
    }

    // 3. Dramatic but escapable gravitational tug on the player's truck within 18m
    // Gently ramp in over the first 1.2s after ejection so the player isn't immediately yanked back
    const ejectRamp = clamp((hole.launchAge - 0.35) / 1.0, 0, 1);
    if (ejectRamp > 0 && truckBody.mass > 0) {
      const tdx = hx - truckBody.position.x;
      const tdy = hy - truckBody.position.y;
      const tdz = hz - truckBody.position.z;
      const tDist = Math.hypot(tdx, tdy, tdz);

      if (tDist < TRUCK_PULL_RADIUS && tDist > 0.2) {
        const invTDist = 1 / tDist;
        const prox = 1 - tDist / TRUCK_PULL_RADIUS;
        // Stronger if closer — driving right into your own loose black hole pulls hard, but boost escapes!
        const pullAccel = (3.2 + prox * prox * 19.5) * ejectRamp;
        const truckMass = truckBody.mass;

        truckBody.wakeUp();
        truckBody.force.x += tdx * invTDist * pullAccel * truckMass;
        truckBody.force.z += tdz * invTDist * pullAccel * truckMass;
        if (tDist < 7.0) {
          const closeProx = 1 - tDist / 7.0;
          truckBody.force.y += tdy * invTDist * pullAccel * 0.28 * closeProx * truckMass;
        }
      }
    }
  }

  private absorbEntity(hole: LooseBlackHoleState, entity: GrabbableEntity): void {
    this.absorbedIds.add(entity.id);

    // Permanently shrink/hide mesh and park physics body safely underground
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

    // Grow the black hole slightly per absorbed entity (capped at 2.4x)
    const growth = entity.kind === 'vehicle' ? 0.14 : 0.065;
    hole.targetScale = Math.min(MAX_LOOSE_SCALE, hole.targetScale + growth);

    this.callbacks.onEntityAbsorbed?.(entity);
  }
}
