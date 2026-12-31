import * as THREE from 'three';
import type { SuburbLayout, TruckVisualRig } from '../types';

export type ChipperMaterialKind = 'wood' | 'gore' | 'clean' | 'metal' | 'rubbish';

const FLYING_CAPACITY = 96;
const SETTLED_CAPACITY = 900;
const GRAVITY = -14.5;
const RETRACTED_DRUM_X = 1.08;
const EXTENDED_DRUM_X = 0.54;
const MAX_DRUM_SPIN_RAD_S = 22.0;

const PALETTES: Record<ChipperMaterialKind, readonly number[]> = {
  wood: [0xc99352, 0xa86f34, 0xdcb278, 0x8c5a2b, 0x6b8e3d],
  gore: [0x990a14, 0x70050c, 0xc4121f, 0x59040a, 0xe6d5c3],
  clean: [0x3b82f6, 0xfacc15, 0xef4444, 0x22c55e, 0xf97316, 0xe879f9, 0xffffff],
  metal: [0x94a3b8, 0x64748b, 0xe2e8f0, 0xf59e0b],
  rubbish: [0x5ea832, 0xc49562, 0x4688d6, 0xe6b822, 0xe05246, 0x334155],
};

interface FlyingChip {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  scale: THREE.Vector3;
  color: THREE.Color;
  age: number;
  maxAge: number;
}

export class WoodChipperSystem {
  private readonly truckRig: TruckVisualRig;
  private readonly layout: SuburbLayout;

  private readonly flyingMesh: THREE.InstancedMesh;
  private readonly settledMesh: THREE.InstancedMesh;
  private readonly flyingChips: FlyingChip[] = [];
  private flyingCursor = 0;

  private settledCursor = 0;
  private settledCount = 0;

  private bladeExtension = 0;
  private drumSpinSpeed = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene, truckRig: TruckVisualRig, layout: SuburbLayout) {
    this.truckRig = truckRig;
    this.layout = layout;

    const chipGeo = new THREE.DodecahedronGeometry(0.11, 0);
    const flyingMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.12,
      flatShading: true,
    });
    const settledMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.1,
      flatShading: true,
    });

    this.flyingMesh = new THREE.InstancedMesh(chipGeo, flyingMat, FLYING_CAPACITY);
    this.flyingMesh.name = 'WoodChipperFlyingInstanced';
    this.flyingMesh.castShadow = false;
    this.flyingMesh.receiveShadow = false;
    this.flyingMesh.frustumCulled = false;

    this.settledMesh = new THREE.InstancedMesh(chipGeo, settledMat, SETTLED_CAPACITY);
    this.settledMesh.name = 'WoodChipperSettledInstanced';
    this.settledMesh.castShadow = false;
    this.settledMesh.receiveShadow = true;
    this.settledMesh.frustumCulled = false;

    const initWhite = new THREE.Color(0xffffff);
    for (let i = 0; i < FLYING_CAPACITY; i++) {
      this.flyingMesh.setMatrixAt(i, this.zeroMatrix);
      this.flyingMesh.setColorAt(i, initWhite);
      this.flyingChips.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        color: new THREE.Color(0xffffff),
        age: 0,
        maxAge: 4.5,
      });
    }
    this.flyingMesh.instanceMatrix.needsUpdate = true;
    if (this.flyingMesh.instanceColor) {
      this.flyingMesh.instanceColor.needsUpdate = true;
    }

    for (let i = 0; i < SETTLED_CAPACITY; i++) {
      this.settledMesh.setMatrixAt(i, this.zeroMatrix);
      this.settledMesh.setColorAt(i, initWhite);
    }
    this.settledMesh.instanceMatrix.needsUpdate = true;
    if (this.settledMesh.instanceColor) {
      this.settledMesh.instanceColor.needsUpdate = true;
    }

    scene.add(this.flyingMesh);
    scene.add(this.settledMesh);
  }

  public emitSpray(
    chuteWorldPos: THREE.Vector3,
    rearDir: THREE.Vector3,
    sideDir: THREE.Vector3,
    kind: ChipperMaterialKind,
    count: number,
    accentHex?: number
  ): void {
    const palette = PALETTES[kind];
    const toSpawn = Math.max(0, Math.min(count, FLYING_CAPACITY));
    let anySpawned = false;

    for (let n = 0; n < toSpawn; n++) {
      const slotIdx = this.flyingCursor;
      this.flyingCursor = (this.flyingCursor + 1) % FLYING_CAPACITY;
      const chip = this.flyingChips[slotIdx];

      chip.active = true;
      chip.age = 0;
      chip.maxAge = 4.2 + Math.random() * 1.0;

      const jitterSide = (Math.random() - 0.5) * 0.42;
      const jitterUp = (Math.random() - 0.5) * 0.24;
      chip.pos.set(
        chuteWorldPos.x + sideDir.x * jitterSide,
        chuteWorldPos.y + jitterUp,
        chuteWorldPos.z + sideDir.z * jitterSide
      );

      const rearSpeed = 5.5 + Math.random() * 6.0;
      const sideSpeed = (Math.random() - 0.5) * 5.2;
      const upSpeed = 1.2 + Math.random() * 3.0;
      chip.vel.set(
        rearDir.x * rearSpeed + sideDir.x * sideSpeed,
        upSpeed,
        rearDir.z * rearSpeed + sideDir.z * sideSpeed
      );

      chip.rot.set(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2
      );
      chip.rotVel.set(
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18,
        (Math.random() - 0.5) * 18
      );

      // Non-uniform chunky woodchip / scrap / mulch silhouette
      if (kind === 'wood') {
        chip.scale.set(
          0.95 + Math.random() * 0.85,
          0.32 + Math.random() * 0.28,
          0.7 + Math.random() * 0.75
        );
      } else if (kind === 'gore') {
        chip.scale.set(
          0.85 + Math.random() * 0.75,
          0.65 + Math.random() * 0.55,
          0.85 + Math.random() * 0.75
        );
      } else {
        chip.scale.set(
          0.8 + Math.random() * 0.85,
          0.36 + Math.random() * 0.45,
          0.75 + Math.random() * 0.8
        );
      }

      if (accentHex !== undefined && Math.random() < 0.48) {
        this.tmpColor.setHex(accentHex);
      } else {
        const hex = palette[Math.floor(Math.random() * palette.length)];
        this.tmpColor.setHex(hex);
      }
      chip.color.copy(this.tmpColor);

      this.dummy.position.copy(chip.pos);
      this.dummy.rotation.copy(chip.rot);
      this.dummy.scale.copy(chip.scale);
      this.dummy.updateMatrix();

      this.flyingMesh.setMatrixAt(slotIdx, this.dummy.matrix);
      this.flyingMesh.setColorAt(slotIdx, chip.color);
      anySpawned = true;
    }

    if (anySpawned) {
      this.flyingMesh.instanceMatrix.needsUpdate = true;
      if (this.flyingMesh.instanceColor) {
        this.flyingMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  public update(dt: number, unlocked: boolean, active: boolean): void {
    const stepDt = Math.min(Math.max(dt, 0.0001), 0.05);

    const group = this.truckRig.woodChipperGroup;
    if (group) {
      group.visible = unlocked;
    }

    const isEngaged = unlocked && active;
    const targetExt = isEngaged ? 1 : 0;
    const extRate = isEngaged ? 6.5 : 5.0;
    this.bladeExtension += (targetExt - this.bladeExtension) * Math.min(1, stepDt * extRate);
    if (Math.abs(targetExt - this.bladeExtension) < 0.002) {
      this.bladeExtension = targetExt;
    }

    const targetSpin = isEngaged ? MAX_DRUM_SPIN_RAD_S : 0;
    const spinRate = isEngaged ? 7.5 : 3.2;
    this.drumSpinSpeed += (targetSpin - this.drumSpinSpeed) * Math.min(1, stepDt * spinRate);
    if (this.drumSpinSpeed < 0.02 && !isEngaged) {
      this.drumSpinSpeed = 0;
    }

    const drumX = RETRACTED_DRUM_X + (EXTENDED_DRUM_X - RETRACTED_DRUM_X) * this.bladeExtension;
    const leftDrum = this.truckRig.chipperLeftDrum;
    const rightDrum = this.truckRig.chipperRightDrum;
    if (leftDrum) {
      leftDrum.position.x = -drumX;
      leftDrum.rotation.z -= this.drumSpinSpeed * stepDt;
    }
    if (rightDrum) {
      rightDrum.position.x = drumX;
      rightDrum.rotation.z += this.drumSpinSpeed * stepDt;
    }

    let flyingDirty = false;
    let settledDirty = false;

    for (let i = 0; i < FLYING_CAPACITY; i++) {
      const chip = this.flyingChips[i];
      if (!chip.active) continue;

      chip.age += stepDt;
      chip.vel.y += GRAVITY * stepDt;
      chip.pos.addScaledVector(chip.vel, stepDt);
      chip.rot.x += chip.rotVel.x * stepDt;
      chip.rot.y += chip.rotVel.y * stepDt;
      chip.rot.z += chip.rotVel.z * stepDt;

      const terrainY = this.layout.getTerrainHeightAt?.(chip.pos.x, chip.pos.z) ?? 0;

      if (chip.pos.y <= terrainY + 0.05) {
        // Immediately bake permanently into the next ring-buffer slot in settledMesh!
        chip.active = false;
        this.flyingMesh.setMatrixAt(i, this.zeroMatrix);
        flyingDirty = true;

        const sSlot = this.settledCursor;
        this.settledCursor = (this.settledCursor + 1) % SETTLED_CAPACITY;
        if (this.settledCount < SETTLED_CAPACITY) {
          this.settledCount++;
        }

        this.dummy.position.set(chip.pos.x, terrainY + 0.032, chip.pos.z);
        this.dummy.rotation.set(
          (Math.random() - 0.5) * 0.22,
          Math.random() * Math.PI * 2,
          (Math.random() - 0.5) * 0.22
        );
        this.dummy.scale.set(
          chip.scale.x * 1.18,
          Math.max(0.22, chip.scale.y * 0.58),
          chip.scale.z * 1.18
        );
        this.dummy.updateMatrix();

        this.settledMesh.setMatrixAt(sSlot, this.dummy.matrix);
        this.settledMesh.setColorAt(sSlot, chip.color);
        settledDirty = true;
      } else if (chip.age >= chip.maxAge) {
        chip.active = false;
        this.flyingMesh.setMatrixAt(i, this.zeroMatrix);
        flyingDirty = true;
      } else {
        this.dummy.position.copy(chip.pos);
        this.dummy.rotation.copy(chip.rot);
        this.dummy.scale.copy(chip.scale);
        this.dummy.updateMatrix();
        this.flyingMesh.setMatrixAt(i, this.dummy.matrix);
        flyingDirty = true;
      }
    }

    if (flyingDirty) {
      this.flyingMesh.instanceMatrix.needsUpdate = true;
    }
    if (settledDirty) {
      this.settledMesh.instanceMatrix.needsUpdate = true;
      if (this.settledMesh.instanceColor) {
        this.settledMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  public getSettledCount(): number {
    return this.settledCount;
  }

  public getBladeExtension(): number {
    return this.bladeExtension;
  }

  public clearSettled(): void {
    for (let i = 0; i < SETTLED_CAPACITY; i++) {
      this.settledMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.settledMesh.instanceMatrix.needsUpdate = true;
    this.settledCursor = 0;
    this.settledCount = 0;

    let hadFlying = false;
    for (let i = 0; i < FLYING_CAPACITY; i++) {
      if (this.flyingChips[i].active) {
        this.flyingChips[i].active = false;
        this.flyingMesh.setMatrixAt(i, this.zeroMatrix);
        hadFlying = true;
      }
    }
    if (hadFlying) {
      this.flyingMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
