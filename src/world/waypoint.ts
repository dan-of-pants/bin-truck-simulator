import * as THREE from 'three';

const BEAM_HEIGHT = 56;

export class WaypointBeacon {
  private readonly scene: THREE.Scene;
  private readonly root: THREE.Group;

  private readonly outerBeam: THREE.Mesh;
  private readonly outerBeamMat: THREE.MeshBasicMaterial;
  private readonly coreBeam: THREE.Mesh;
  private readonly coreBeamMat: THREE.MeshBasicMaterial;

  private readonly outerRing: THREE.Mesh;
  private readonly outerRingMat: THREE.MeshBasicMaterial;
  private readonly innerRing: THREE.Mesh;
  private readonly innerRingMat: THREE.MeshBasicMaterial;

  private readonly lowDiamondGroup: THREE.Group;
  private readonly highDiamondGroup: THREE.Group;

  private activePos: { x: number; z: number } | null = null;
  private animTime = 0;

  public constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'WaypointBeacon';
    this.root.visible = false;

    // 1. Tall 56m glowing cyan-to-gold vertical sky-beam cylinder (vertex-colored gradient)
    const outerBeamGeo = new THREE.CylinderGeometry(0.95, 1.4, BEAM_HEIGHT, 20, 8, true);
    const posAttr = outerBeamGeo.attributes.position;
    const colors = new Float32Array(posAttr.count * 3);
    const bottomColor = new THREE.Color(0x22d3ee); // Electric cyan base
    const midColor = new THREE.Color(0x67e8f9); // Luminous aqua-cyan
    const topColor = new THREE.Color(0xfde047); // Radiant gold sky tip
    const tmpColor = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const t = THREE.MathUtils.clamp((posAttr.getY(i) + BEAM_HEIGHT * 0.5) / BEAM_HEIGHT, 0, 1);
      if (t < 0.45) {
        tmpColor.copy(bottomColor).lerp(midColor, t / 0.45);
      } else {
        tmpColor.copy(midColor).lerp(topColor, (t - 0.45) / 0.55);
      }
      // Subtle fade right at the very top tip so the sky-beam melts cleanly into the sky
      const topFade = t > 0.85 ? 1 - ((t - 0.85) / 0.15) * 0.72 : 1;
      colors[i * 3] = tmpColor.r * topFade;
      colors[i * 3 + 1] = tmpColor.g * topFade;
      colors[i * 3 + 2] = tmpColor.b * topFade;
    }
    outerBeamGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    this.outerBeamMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.outerBeam = new THREE.Mesh(outerBeamGeo, this.outerBeamMat);
    this.outerBeam.position.y = BEAM_HEIGHT * 0.5;
    this.outerBeam.castShadow = false;
    this.outerBeam.receiveShadow = false;
    this.outerBeam.frustumCulled = false;
    this.root.add(this.outerBeam);

    // Brighter slender inner core beam
    const coreBeamGeo = new THREE.CylinderGeometry(0.32, 0.5, BEAM_HEIGHT, 14, 1, true);
    this.coreBeamMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.coreBeam = new THREE.Mesh(coreBeamGeo, this.coreBeamMat);
    this.coreBeam.position.y = BEAM_HEIGHT * 0.5;
    this.coreBeam.castShadow = false;
    this.coreBeam.receiveShadow = false;
    this.coreBeam.frustumCulled = false;
    this.root.add(this.coreBeam);

    // 2. Pulsing double ground ring at y + 0.12
    const outerRingGeo = new THREE.RingGeometry(2.15, 2.85, 36);
    this.outerRingMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.outerRing = new THREE.Mesh(outerRingGeo, this.outerRingMat);
    this.outerRing.rotation.x = -Math.PI * 0.5;
    this.outerRing.position.y = 0.12;
    this.outerRing.castShadow = false;
    this.root.add(this.outerRing);

    const innerRingGeo = new THREE.RingGeometry(1.1, 1.6, 36);
    this.innerRingMat = new THREE.MeshBasicMaterial({
      color: 0xfde047,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.innerRing = new THREE.Mesh(innerRingGeo, this.innerRingMat);
    this.innerRing.rotation.x = -Math.PI * 0.5;
    this.innerRing.position.y = 0.14;
    this.innerRing.castShadow = false;
    this.root.add(this.innerRing);

    // 3. Large spinning golden-cyan floating diamond hovering 6.5m above ground
    this.lowDiamondGroup = this.createDiamondMarker(1.35, 0xfde047, 0x22d3ee);
    this.lowDiamondGroup.position.y = 6.5;
    this.root.add(this.lowDiamondGroup);

    // 4. Higher sky diamond at 26m so it's unmistakable over houses & Alpine peaks!
    this.highDiamondGroup = this.createDiamondMarker(2.3, 0x38bdf8, 0xfde047);
    this.highDiamondGroup.position.y = 26.0;
    this.root.add(this.highDiamondGroup);

    this.scene.add(this.root);
  }

  private createDiamondMarker(
    radius: number,
    coreColor: number,
    wireColor: number
  ): THREE.Group {
    const group = new THREE.Group();

    const coreGeo = new THREE.OctahedronGeometry(radius, 0);
    const coreMat = new THREE.MeshBasicMaterial({
      color: coreColor,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.scale.set(1, 1.55, 1);
    core.castShadow = false;

    const haloGeo = new THREE.OctahedronGeometry(radius * 1.24, 0);
    const haloMat = new THREE.MeshBasicMaterial({
      color: wireColor,
      wireframe: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.scale.set(1, 1.55, 1);
    halo.castShadow = false;

    group.add(core, halo);
    return group;
  }

  public setWaypoint(x: number, y: number, z: number): void {
    this.root.position.set(x, y, z);
    this.root.visible = true;
    this.activePos = { x, z };
  }

  public clearWaypoint(): void {
    this.root.visible = false;
    this.activePos = null;
  }

  public getPosition(): { x: number; z: number } | null {
    return this.activePos ? { x: this.activePos.x, z: this.activePos.z } : null;
  }

  public update(dt: number): void {
    if (!this.root.visible) return;
    const safeDt = Math.min(Math.max(dt, 0.001), 0.05);
    this.animTime += safeDt;

    const pulse = 0.5 + 0.5 * Math.sin(this.animTime * 3.4);
    const slowPulse = 0.5 + 0.5 * Math.sin(this.animTime * 2.1);

    // Spin & gently bob both golden-cyan diamonds
    this.lowDiamondGroup.rotation.y = this.animTime * 1.75;
    this.lowDiamondGroup.position.y = 6.5 + Math.sin(this.animTime * 2.6) * 0.55;

    this.highDiamondGroup.rotation.y = -this.animTime * 1.25;
    this.highDiamondGroup.position.y = 26.0 + Math.cos(this.animTime * 2.0) * 0.85;

    // Pulse vertical sky-beam opacity & gentle breathing radius
    const beamScale = 0.92 + slowPulse * 0.2;
    this.outerBeam.scale.set(beamScale, 1, beamScale);
    this.outerBeamMat.opacity = 0.26 + pulse * 0.16;

    const coreScale = 0.86 + pulse * 0.28;
    this.coreBeam.scale.set(coreScale, 1, coreScale);
    this.coreBeamMat.opacity = 0.34 + (1 - pulse) * 0.22;

    // Pulse double ground rings
    const outerScale = 0.92 + pulse * 0.24;
    this.outerRing.scale.set(outerScale, outerScale, 1);
    this.outerRingMat.opacity = 0.58 + (1 - pulse) * 0.34;

    const innerScale = 0.85 + (1 - pulse) * 0.22;
    this.innerRing.scale.set(innerScale, innerScale, 1);
    this.innerRingMat.opacity = 0.65 + pulse * 0.3;
  }

  public dispose(): void {
    this.scene.remove(this.root);
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) m.dispose();
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
