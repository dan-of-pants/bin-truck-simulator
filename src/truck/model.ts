import * as THREE from 'three';
import type { TruckVisualRig } from '../types.ts';
import { mergeStaticChildren } from '../utils/optimize.ts';

let cachedContactShadowTex: THREE.CanvasTexture | null = null;

function getContactShadowTexture(): THREE.CanvasTexture | null {
  if (cachedContactShadowTex) return cachedContactShadowTex;
  if (typeof document === 'undefined') return null;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, size * 0.12, half, half, half);
    grad.addColorStop(0.0, 'rgba(6, 10, 18, 0.96)');
    grad.addColorStop(0.45, 'rgba(8, 12, 22, 0.74)');
    grad.addColorStop(0.78, 'rgba(10, 14, 24, 0.24)');
    grad.addColorStop(1.0, 'rgba(10, 14, 24, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  cachedContactShadowTex = tex;
  return tex;
}

function makeFlatMat(
  color: number,
  options: {
    roughness?: number;
    metalness?: number;
    emissive?: number;
    emissiveIntensity?: number;
    transparent?: boolean;
    opacity?: number;
    vertexColors?: boolean;
  } = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: options.roughness ?? 0.65,
    metalness: options.metalness ?? 0.1,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
    vertexColors: options.vertexColors ?? false,
  });
}

function addShadows(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

function createWheel(
  tyreMat: THREE.MeshStandardMaterial,
  lugMat: THREE.MeshStandardMaterial,
  rimMat: THREE.MeshStandardMaterial,
  hubMat: THREE.MeshStandardMaterial,
  sideSign: -1 | 1,
): THREE.Group {
  const wheelGroup = new THREE.Group();
  const radius = 0.52;
  const width = 0.38;

  // Main chunky low-poly tyre cylinder oriented along X axis
  const tyreGeo = new THREE.CylinderGeometry(radius * 0.96, radius * 0.96, width, 14);
  tyreGeo.rotateZ(Math.PI / 2);
  const tyre = new THREE.Mesh(tyreGeo, tyreMat);
  wheelGroup.add(tyre);

  // Chunky tread lugs around circumference for playful low-poly silhouette
  const lugCount = 10;
  const lugGeo = new THREE.BoxGeometry(width * 0.92, 0.08, 0.12);
  for (let i = 0; i < lugCount; i++) {
    const angle = (i / lugCount) * Math.PI * 2;
    const lug = new THREE.Mesh(lugGeo, lugMat);
    lug.position.set(0, Math.cos(angle) * (radius - 0.02), Math.sin(angle) * (radius - 0.02));
    lug.rotation.x = angle;
    wheelGroup.add(lug);
  }

  // Rim dish
  const rimGeo = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.03, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  wheelGroup.add(rim);

  // Outer hubcap & bolt ring on outward-facing side
  const hubGeo = new THREE.CylinderGeometry(radius * 0.26, radius * 0.3, 0.09, 8);
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, hubMat);
  hub.position.x = sideSign * (width * 0.5 + 0.02);
  wheelGroup.add(hub);

  const boltGeo = new THREE.BoxGeometry(0.05, 0.05, 0.05);
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * Math.PI * 2;
    const bolt = new THREE.Mesh(boltGeo, tyreMat);
    bolt.position.set(
      sideSign * (width * 0.5 + 0.02),
      Math.cos(angle) * (radius * 0.4),
      Math.sin(angle) * (radius * 0.4),
    );
    wheelGroup.add(bolt);
  }

  addShadows(wheelGroup);
  mergeStaticChildren(wheelGroup, { castShadow: true, receiveShadow: false });
  return wheelGroup;
}

function createHopperFillMesh(): THREE.Mesh {
  // Build a cohesive, lumpy compacted garbage bale whose base sits at local y = 0 and peak at y ~ 1.32.
  // Only shown when rubbish has actually been compacted (compactedFloor > 2%); loose uncompacted rubbish
  // is rendered purely by genuine 3D physics objects inside the hopper!
  const width = 1.82;
  const length = 3.24;
  const maxHeight = 1.32;
  const segX = 7;
  const segY = 3;
  const segZ = 11;

  const baseGeo = new THREE.BoxGeometry(width, maxHeight, length, segX, segY, segZ);
  baseGeo.translate(0, maxHeight * 0.5, 0);

  const nonIndexed = baseGeo.toNonIndexed();
  baseGeo.dispose();

  const pos = nonIndexed.getAttribute('position');
  const v = new THREE.Vector3();

  // Organic rounded garbage-bale lumps (no flat geometric grid look)
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const nx = v.x / (width * 0.5);
    const nz = v.z / (length * 0.5);
    const ny = v.y / maxHeight;

    if (ny > 0.02) {
      const edgeTaper = Math.max(0.32, 1 - 0.38 * (nx * nx * 0.68 + nz * nz * 0.45));
      const lump =
        Math.sin(v.x * 2.6 + v.z * 1.9) * 0.14 +
        Math.cos(v.z * 3.1 - v.x * 2.2) * 0.11 +
        Math.sin(v.x * 5.2 - v.z * 4.4) * 0.05;
      v.y = Math.max(0.06, v.y * edgeTaper + lump * ny);
      v.x *= 1 - ny * 0.06;
      v.z *= 1 - ny * 0.04;
    }
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  // Cohesive earthy/industrial compressed garbage bale tones (clustered smoothly — no rainbow checkerboard!)
  const balePalette = [
    new THREE.Color(0x272d36), // dark black bin-bag plastic
    new THREE.Color(0x323a44), // charcoal plastic sack
    new THREE.Color(0x465b38), // muted compressed garden waste
    new THREE.Color(0x7c6244), // damp crushed kraft cardboard
    new THREE.Color(0x3d4652), // compressed dark slate wrap
    new THREE.Color(0x5b6b49), // olive composted scraps
  ];

  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    // Low-frequency spatial clustering so adjacent faces form coherent compressed bags/boxes
    const clusterWave =
      0.5 +
      0.28 * Math.sin(cx * 2.1 + cz * 1.45 + cy * 1.8) +
      0.22 * Math.cos(cz * 2.35 - cx * 1.7);
    const idx = Math.min(
      balePalette.length - 1,
      Math.max(0, Math.floor(clusterWave * balePalette.length))
    );
    const col = balePalette[idx];
    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = col.r;
      colors[(i + k) * 3 + 1] = col.g;
      colors[(i + k) * 3 + 2] = col.b;
    }
  }

  nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  nonIndexed.computeVertexNormals();

  const fillMat = makeFlatMat(0xffffff, {
    roughness: 0.9,
    metalness: 0.04,
    vertexColors: true,
  });

  const mesh = new THREE.Mesh(nonIndexed, fillMat);
  mesh.name = 'HopperFillMesh';
  mesh.position.set(0, 1.02, 1.15);
  mesh.scale.set(1, 0.01, 1);
  mesh.visible = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

export function createTruckModel(): TruckVisualRig {
  const root = new THREE.Group();
  root.name = 'BinTruckRoot';

  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'TruckBodyGroup';
  root.add(bodyGroup);

  // --- Shared Stylized Palette ---
  const councilLimeMat = makeFlatMat(0xc4e028, { roughness: 0.45, metalness: 0.08 });
  const cabWhiteMat = makeFlatMat(0xf4f6f0, { roughness: 0.45, metalness: 0.05 });
  const safetyOrangeMat = makeFlatMat(0xff6b1a, { roughness: 0.45, metalness: 0.08 });
  const hazardYellowMat = makeFlatMat(0xffd020, { roughness: 0.45, metalness: 0.05 });
  const chassisDarkMat = makeFlatMat(0x2a2f36, { roughness: 0.78, metalness: 0.2 });
  const hopperInnerMat = makeFlatMat(0x4a525c, { roughness: 0.82, metalness: 0.25 });
  const steelMat = makeFlatMat(0x6c7682, { roughness: 0.55, metalness: 0.45 });
  const chromeMat = makeFlatMat(0xdde4ec, { roughness: 0.22, metalness: 0.78 });
  const windshieldMat = makeFlatMat(0x1a2c3d, { roughness: 0.12, metalness: 0.35 });
  const indicatorMat = makeFlatMat(0xff941a, {
    roughness: 0.3,
    emissive: 0xff7700,
    emissiveIntensity: 0.35,
  });
  const tyreMat = makeFlatMat(0x222529, { roughness: 0.9, metalness: 0.05 });
  const lugMat = makeFlatMat(0x181a1d, { roughness: 0.92, metalness: 0.05 });
  const rimMat = makeFlatMat(0xe6ecf2, { roughness: 0.35, metalness: 0.45 });
  const hubMat = makeFlatMat(0xff6b1a, { roughness: 0.4, metalness: 0.2 });

  const brakeLightMats: THREE.MeshStandardMaterial[] = [];
  const reverseLightMats: THREE.MeshStandardMaterial[] = [];
  const headlightMats: THREE.MeshStandardMaterial[] = [];
  const headlightSpots: THREE.SpotLight[] = [];

  // =========================================================
  // 1. CHASSIS FRAME, BUMPERS & SIDE EQUIPMENT
  // =========================================================
  const chassisFrame = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.24, 6.05), chassisDarkMat);
  chassisFrame.position.set(0, 0.82, 0.0);
  bodyGroup.add(chassisFrame);

  // Side chassis skirts & mudguard steps
  for (const side of [-1, 1] as const) {
    // Mid-side fuel tank (-X) / hydraulic tank (+X)
    const tankWidth = 0.36;
    const tank = new THREE.Mesh(
      new THREE.BoxGeometry(tankWidth, 0.42, 1.35),
      side === -1 ? steelMat : safetyOrangeMat,
    );
    tank.position.set(side * 0.96, 0.72, -0.2);
    bodyGroup.add(tank);

    // Front wheel arch eyebrow
    const frontArch = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 1.24), chassisDarkMat);
    frontArch.position.set(side * 1.13, 1.15, -2.05);
    bodyGroup.add(frontArch);

    // Rear mudguard over rear wheels
    const rearArch = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 1.32), chassisDarkMat);
    rearArch.position.set(side * 1.14, 1.15, 1.75);
    bodyGroup.add(rearArch);

    // Mudflaps behind rear wheels
    const mudflap = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 0.05), chassisDarkMat);
    mudflap.position.set(side * 1.14, 0.65, 2.38);
    bodyGroup.add(mudflap);

    // Cab entry step
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.64), chromeMat);
    step.position.set(side * 1.14, 0.62, -2.05);
    bodyGroup.add(step);
  }

  // Front Bumper (z ~ -3.2)
  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.36, 0.32), chassisDarkMat);
  frontBumper.position.set(0, 0.72, -3.14);
  bodyGroup.add(frontBumper);

  for (const side of [-1, 1] as const) {
    const bumperCorner = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.36), safetyOrangeMat);
    bumperCorner.position.set(side * 1.06, 0.72, -3.14);
    bodyGroup.add(bumperCorner);

    // Front tow hooks
    const towHook = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.16), hazardYellowMat);
    towHook.position.set(side * 0.58, 0.62, -3.32);
    bodyGroup.add(towHook);
  }

  // Rear Hazard-Stripe Bumper (z ~ +3.2)
  const rearBumperBase = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.34, 0.28), chassisDarkMat);
  rearBumperBase.position.set(0, 0.72, 3.16);
  bodyGroup.add(rearBumperBase);

  // Alternating hazard stripes on rear bumper face
  const stripeCount = 8;
  const stripeW = 2.24 / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const stripeMat = i % 2 === 0 ? hazardYellowMat : chassisDarkMat;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(stripeW * 0.92, 0.22, 0.06), stripeMat);
    stripe.position.set(-1.12 + stripeW * (i + 0.5), 0.72, 3.3);
    bodyGroup.add(stripe);
  }

  // Rear Brake Lights & Reverse Lights
  for (const side of [-1, 1] as const) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.24, 0.1), chassisDarkMat);
    housing.position.set(side * 0.84, 1.02, 3.16);
    bodyGroup.add(housing);

    const brakeMat = makeFlatMat(0xcc1818, {
      roughness: 0.25,
      emissive: 0xff1a1a,
      emissiveIntensity: 0.25,
    });
    brakeLightMats.push(brakeMat);
    const brakeLens = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.07), brakeMat);
    brakeLens.position.set(side * 0.94, 1.02, 3.21);
    bodyGroup.add(brakeLens);

    const revMat = makeFlatMat(0xedf4ff, {
      roughness: 0.2,
      emissive: 0xffffff,
      emissiveIntensity: 0.05,
    });
    reverseLightMats.push(revMat);
    const revLens = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.07), revMat);
    revLens.position.set(side * 0.69, 1.02, 3.21);
    bodyGroup.add(revLens);
  }

  // =========================================================
  // 2. CHUNKY CAB (z ~ -3.1 to -1.0)
  // =========================================================
  // Lower cab body (bright council lime-yellow)
  const cabLower = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.98, 2.08), councilLimeMat);
  cabLower.position.set(0, 1.38, -2.06);
  bodyGroup.add(cabLower);

  // Safety orange beltline stripe around lower cab
  const cabStripe = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.16, 2.1), safetyOrangeMat);
  cabStripe.position.set(0, 1.76, -2.06);
  bodyGroup.add(cabStripe);

  // Upper cab greenhouse (white council roof & pillars)
  const cabUpper = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.88, 1.88), cabWhiteMat);
  cabUpper.position.set(0, 2.28, -2.0);
  bodyGroup.add(cabUpper);

  // Slightly raised roof cap + orange sun visor over windshield
  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.14, 1.66), cabWhiteMat);
  roofCap.position.set(0, 2.78, -1.96);
  bodyGroup.add(roofCap);

  const sunVisor = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.14, 0.34), safetyOrangeMat);
  sunVisor.position.set(0, 2.66, -3.02);
  sunVisor.rotation.x = 0.24;
  bodyGroup.add(sunVisor);

  // Wraparound glossy dark windshield (front + side corner panes + door glass)
  const windshieldFront = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.66, 0.12), windshieldMat);
  windshieldFront.position.set(0, 2.26, -2.93);
  windshieldFront.rotation.x = -0.06;
  bodyGroup.add(windshieldFront);

  for (const side of [-1, 1] as const) {
    // Side door window
    const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.62, 1.24), windshieldMat);
    sideWin.position.set(side * 1.07, 2.26, -2.14);
    bodyGroup.add(sideWin);

    // Door handle
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.22), chromeMat);
    handle.position.set(side * 1.15, 1.56, -1.66);
    bodyGroup.add(handle);

    // Side mirrors on stalks
    const mirrorGroup = new THREE.Group();
    const stalkTop = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.04), chromeMat);
    stalkTop.position.set(side * 1.2, 2.48, -2.74);
    mirrorGroup.add(stalkTop);

    const stalkBot = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.04), chromeMat);
    stalkBot.position.set(side * 1.2, 1.98, -2.74);
    mirrorGroup.add(stalkBot);

    const mirrorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.52, 0.22), chassisDarkMat);
    mirrorHousing.position.set(side * 1.34, 2.23, -2.76);
    mirrorGroup.add(mirrorHousing);

    const mirrorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.44, 0.16), chromeMat);
    mirrorGlass.position.set(side * 1.34, 2.23, -2.66);
    mirrorGroup.add(mirrorGlass);

    bodyGroup.add(mirrorGroup);
  }

  // Front Grille, Badge, Headlights & Indicators
  const grilleRecess = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.5, 0.08), chassisDarkMat);
  grilleRecess.position.set(0, 1.28, -3.11);
  bodyGroup.add(grilleRecess);

  for (let i = 0; i < 3; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.06, 0.1), chromeMat);
    slat.position.set(0, 1.14 + i * 0.14, -3.13);
    bodyGroup.add(slat);
  }

  // Council badge emblem on front nose
  const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.06, 6), safetyOrangeMat);
  badge.rotation.x = Math.PI / 2;
  badge.position.set(0, 1.62, -3.12);
  bodyGroup.add(badge);

  for (const side of [-1, 1] as const) {
    const headlightMat = makeFlatMat(0xfff7d6, {
      roughness: 0.2,
      metalness: 0.1,
      emissive: 0xffe999,
      emissiveIntensity: 0.25,
    });
    headlightMats.push(headlightMat);

    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.1), headlightMat);
    headlight.position.set(side * 0.84, 1.18, -3.11);
    bodyGroup.add(headlight);

    // Real SpotLight beam mounted at front headlight pointing forward-and-down along -Z
    const spotTarget = new THREE.Object3D();
    spotTarget.name = side < 0 ? 'HeadlightTargetL' : 'HeadlightTargetR';
    spotTarget.position.set(side * 0.85, 0.0, -18);
    bodyGroup.add(spotTarget);

    const spot = new THREE.SpotLight(0xfff4d2, 0, 55, Math.PI / 5.5, 0.55, 0.65);
    spot.name = side < 0 ? 'HeadlightSpotL' : 'HeadlightSpotR';
    spot.position.set(side * 0.84, 1.18, -3.18);
    spot.target = spotTarget;
    spot.castShadow = false;
    spot.visible = false;
    bodyGroup.add(spot);
    headlightSpots.push(spot);

    const indicator = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.1), indicatorMat);
    indicator.position.set(side * 1.07, 1.18, -3.1);
    bodyGroup.add(indicator);
  }

  // Chrome Vertical Exhaust Stack behind cab (driver side +X)
  const exhaustBaseX = 1.06;
  const exhaustBaseZ = -0.94;
  const exhaustPipe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.075, 0.085, 2.15, 8),
    chromeMat,
  );
  exhaustPipe.position.set(exhaustBaseX, 2.04, exhaustBaseZ);
  bodyGroup.add(exhaustPipe);

  const heatShield = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.95, 8), steelMat);
  heatShield.position.set(exhaustBaseX, 1.85, exhaustBaseZ);
  bodyGroup.add(heatShield);

  const exhaustTip = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.24, 8), chromeMat);
  exhaustTip.position.set(exhaustBaseX, 3.14, exhaustBaseZ + 0.04);
  exhaustTip.rotation.x = 0.42;
  bodyGroup.add(exhaustTip);

  const exhaustLocal = new THREE.Vector3(exhaustBaseX, 3.22, exhaustBaseZ + 0.08);

  // Rotating Amber Roof Warning Beacon
  const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.1, 8), chassisDarkMat);
  beaconBase.position.set(0, 2.88, -1.96);
  bodyGroup.add(beaconBase);

  const beaconPivot = new THREE.Group();
  beaconPivot.name = 'WarningBeaconPivot';
  beaconPivot.position.set(0, 2.98, -1.96);
  bodyGroup.add(beaconPivot);

  const beaconReflectorMat = makeFlatMat(0xffaa00, {
    roughness: 0.2,
    emissive: 0xff8800,
    emissiveIntensity: 2.2,
  });
  const beaconBar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.24), beaconReflectorMat);
  beaconPivot.add(beaconBar);

  const beaconDomeMat = makeFlatMat(0xff9900, {
    roughness: 0.18,
    metalness: 0.05,
    emissive: 0xff6600,
    emissiveIntensity: 0.75,
    transparent: true,
    opacity: 0.78,
  });
  const beaconDome = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.22, 8), beaconDomeMat);
  beaconDome.position.y = 0.03;
  beaconPivot.add(beaconDome);

  // =========================================================
  // 3. OPEN-TOP REAR HOPPER (z ~ -0.8 to +3.1)
  // =========================================================
  const hopperFloor = new THREE.Mesh(new THREE.BoxGeometry(2.32, 0.16, 3.92), hopperInnerMat);
  hopperFloor.position.set(0, 0.94, 1.14);
  bodyGroup.add(hopperFloor);

  // Left & Right Thick Side Walls with structural ribs
  for (const side of [-1, 1] as const) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.72, 3.92), councilLimeMat);
    wall.position.set(side * 1.06, 1.86, 1.14);
    bodyGroup.add(wall);

    // Orange top rail lip
    const topLip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 3.96), safetyOrangeMat);
    topLip.position.set(side * 1.06, 2.74, 1.14);
    bodyGroup.add(topLip);

    // Side white panel stripe
    const sideStripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 3.6), cabWhiteMat);
    sideStripe.position.set(side * 1.17, 1.82, 1.16);
    bodyGroup.add(sideStripe);

    // Structural vertical exterior ribs
    for (let r = 0; r < 5; r++) {
      const ribZ = -0.45 + r * 0.82;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.66, 0.14), councilLimeMat);
      rib.position.set(side * 1.18, 1.86, ribZ);
      bodyGroup.add(rib);
    }

    // Interior guide rail for compactor paddle
    const guideRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 3.45), steelMat);
    guideRail.position.set(side * 0.92, 1.48, 1.1);
    bodyGroup.add(guideRail);
  }

  // Front Hopper Bulkhead Wall (z ~ -0.72)
  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(2.26, 1.78, 0.22), councilLimeMat);
  frontWall.position.set(0, 1.88, -0.72);
  bodyGroup.add(frontWall);

  const frontSplashLip = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.18, 0.36), safetyOrangeMat);
  frontSplashLip.position.set(0, 2.8, -0.68);
  frontSplashLip.rotation.x = 0.25;
  bodyGroup.add(frontSplashLip);

  // Rear Tailgate Wall (slightly lower so player can see the colorful trash mound from behind)
  const rearWall = new THREE.Mesh(new THREE.BoxGeometry(2.26, 1.48, 0.22), councilLimeMat);
  rearWall.position.set(0, 1.74, 3.0);
  bodyGroup.add(rearWall);

  const rearTopLip = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.14, 0.26), safetyOrangeMat);
  rearTopLip.position.set(0, 2.5, 3.0);
  bodyGroup.add(rearTopLip);

  // Heavy Mounting Plate on -X Left Kerbside for Hydraulic Arm
  const armBracket = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.68, 0.86), chassisDarkMat);
  armBracket.position.set(-1.15, 1.25, -0.35);
  bodyGroup.add(armBracket);

  const armMount = new THREE.Group();
  armMount.name = 'HydraulicArmMount';
  armMount.position.set(-1.18, 1.25, -0.35);
  bodyGroup.add(armMount);

  // Compactor Paddle inside hopper (moves along Z inside [-0.35 .. +2.1])
  const compactorPaddle = new THREE.Group();
  compactorPaddle.name = 'CompactorPaddle';
  compactorPaddle.position.set(0, 1.56, -0.35);
  bodyGroup.add(compactorPaddle);

  const paddleBlade = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.06, 0.16), safetyOrangeMat);
  paddleBlade.rotation.x = -0.24;
  compactorPaddle.add(paddleBlade);

  const paddleScraper = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.18, 0.2), steelMat);
  paddleScraper.position.set(0, -0.46, 0.12);
  compactorPaddle.add(paddleScraper);

  // Side slide shoes riding on the interior guide rails
  for (const side of [-1, 1] as const) {
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.24, 0.42), chassisDarkMat);
    shoe.position.set(side * 0.88, -0.08, -0.04);
    compactorPaddle.add(shoe);

    // Hydraulic push piston bar extending slightly rearward toward bulkhead
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.55, 8), chromeMat);
    piston.rotation.x = Math.PI / 2;
    piston.position.set(side * 0.48, -0.06, -0.28);
    compactorPaddle.add(piston);
  }

  // Colorful Low-Poly Hopper Fill Mound
  const hopperFillMesh = createHopperFillMesh();
  bodyGroup.add(hopperFillMesh);

  // Drop point in bodyGroup local space above the open hopper
  const hopperDropLocal = new THREE.Vector3(0, 2.95, 0.95);

  // Enable shadows across all solid body parts
  addShadows(bodyGroup);

  // Twin Turbo Boost Exhaust Flames (outer blazing orange cone + bright cyan inner core)
  // Added after addShadows so flame cones never cast solid shadows.
  const boostFlameMeshes: THREE.Mesh[] = [];

  const outerFlameGeo = new THREE.ConeGeometry(0.19, 1.05, 6);
  outerFlameGeo.translate(0, 0.525, 0);
  const outerFlameMat = makeFlatMat(0xff6b00, {
    roughness: 0.2,
    metalness: 0.0,
    emissive: 0xff5500,
    emissiveIntensity: 2.6,
    transparent: true,
    opacity: 0.86,
  });
  outerFlameMat.depthWrite = false;
  const outerFlame = new THREE.Mesh(outerFlameGeo, outerFlameMat);
  outerFlame.name = 'BoostFlameOuter';
  outerFlame.position.copy(exhaustLocal);
  outerFlame.visible = false;
  outerFlame.castShadow = false;
  outerFlame.receiveShadow = false;
  bodyGroup.add(outerFlame);

  const innerFlameGeo = new THREE.ConeGeometry(0.105, 0.68, 6);
  innerFlameGeo.translate(0, 0.34, 0);
  const innerFlameMat = makeFlatMat(0x55ffff, {
    roughness: 0.15,
    metalness: 0.0,
    emissive: 0x00eeff,
    emissiveIntensity: 3.4,
    transparent: true,
    opacity: 0.94,
  });
  innerFlameMat.depthWrite = false;
  const innerFlame = new THREE.Mesh(innerFlameGeo, innerFlameMat);
  innerFlame.name = 'BoostFlameInner';
  innerFlame.position.copy(exhaustLocal);
  innerFlame.visible = false;
  innerFlame.castShadow = false;
  innerFlame.receiveShadow = false;
  bodyGroup.add(innerFlame);

  boostFlameMeshes.push(outerFlame, innerFlame);

  // =========================================================
  // 3A. RETRACTABLE INDUSTRIAL WOOD CHIPPER ATTACHMENT (UNLOCKABLE)
  // =========================================================
  const woodChipperGroup = new THREE.Group();
  woodChipperGroup.name = 'WoodChipperGroup';
  woodChipperGroup.visible = false;
  bodyGroup.add(woodChipperGroup);

  const chipperBladeMat = makeFlatMat(0x94a3b8, { roughness: 0.32, metalness: 0.78 });
  const chipperShaftMat = makeFlatMat(0x3b424d, { roughness: 0.5, metalness: 0.65 });

  const buildChipperDrum = (sideSign: -1 | 1): THREE.Group => {
    const drum = new THREE.Group();
    drum.name = sideSign < 0 ? 'ChipperLeftDrum' : 'ChipperRightDrum';
    // Tucked discreetly inside inner hopper wall (x = ±0.96, scale.x compressed & hidden when OFF!)
    // Inner hopper wall is at ~±0.95, outer wall at ±1.18 -> compact radius 0.195 stays strictly inside!
    drum.position.set(sideSign * 0.96, 1.65, 1.3);
    drum.scale.set(0.05, 1, 1);
    drum.visible = false;

    // Heavy steel main shaft (length 2.02m along local Z)
    const shaftGeo = new THREE.CylinderGeometry(0.095, 0.095, 2.02, 8);
    shaftGeo.rotateX(Math.PI / 2);
    const shaft = new THREE.Mesh(shaftGeo, chipperShaftMat);
    drum.add(shaft);

    // 8 alternating chunky serrated steel saw discs with angled shredder teeth (compact radius 0.195)
    const discCount = 8;
    const discGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.05, 8);
    discGeo.rotateX(Math.PI / 2);
    const toothGeo = new THREE.BoxGeometry(0.085, 0.095, 0.055);
    for (let d = 0; d < discCount; d++) {
      const zOff = -0.82 + (d / (discCount - 1)) * 1.64;
      const baseAngle = d * (Math.PI / 8) + (sideSign > 0 ? Math.PI / 16 : 0);

      const disc = new THREE.Mesh(discGeo, chipperBladeMat);
      disc.position.set(0, 0, zOff);
      disc.rotation.z = baseAngle;
      drum.add(disc);

      for (let t = 0; t < 4; t++) {
        const a = baseAngle + (t * Math.PI) / 2;
        const tooth = new THREE.Mesh(toothGeo, chipperBladeMat);
        tooth.position.set(Math.cos(a) * 0.185, Math.sin(a) * 0.185, zOff);
        tooth.rotation.z = a + sideSign * 0.35;
        drum.add(tooth);
      }
    }

    // Hazard-yellow mounting end-caps on front & rear bearings
    const capGeo = new THREE.CylinderGeometry(0.135, 0.135, 0.08, 8);
    capGeo.rotateX(Math.PI / 2);
    for (const endZ of [-0.99, 0.99]) {
      const cap = new THREE.Mesh(capGeo, hazardYellowMat);
      cap.position.set(0, 0, endZ);
      drum.add(cap);
    }

    mergeStaticChildren(drum, { castShadow: false, receiveShadow: true });
    return drum;
  };

  const chipperLeftDrum = buildChipperDrum(-1);
  const chipperRightDrum = buildChipperDrum(1);
  woodChipperGroup.add(chipperLeftDrum, chipperRightDrum);

  // Rear Chipper Discharge Chute & Deflector Hood bolted onto rear hopper tailgate (z ~ 3.2, y ~ 2.05)
  const chipperChuteGroup = new THREE.Group();
  chipperChuteGroup.name = 'ChipperDischargeChute';

  // Heavy dark-steel tailgate mounting flange
  const chuteFlange = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.68, 0.14), chassisDarkMat);
  chuteFlange.position.set(0, 2.05, 3.12);
  chipperChuteGroup.add(chuteFlange);

  // Safety-orange main discharge chute duct angled slightly upward/rearward
  const chuteDuct = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.52, 0.58), safetyOrangeMat);
  chuteDuct.position.set(0, 2.16, 3.36);
  chuteDuct.rotation.x = -0.22;
  chipperChuteGroup.add(chuteDuct);

  // Dark steel inner discharge mouth opening
  const chuteMouth = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.38, 0.12), chassisDarkMat);
  chuteMouth.position.set(0, 2.22, 3.63);
  chuteMouth.rotation.x = -0.22;
  chipperChuteGroup.add(chuteMouth);

  // Angled top deflector hood & hazard-yellow warning lip overhanging the mouth
  const deflectorHood = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.1, 0.48), safetyOrangeMat);
  deflectorHood.position.set(0, 2.52, 3.68);
  deflectorHood.rotation.x = 0.34;
  chipperChuteGroup.add(deflectorHood);

  const hoodHazardStrip = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.07, 0.12), hazardYellowMat);
  hoodHazardStrip.position.set(0, 2.45, 3.9);
  hoodHazardStrip.rotation.x = 0.34;
  chipperChuteGroup.add(hoodHazardStrip);

  // Side reinforcement gussets & sleek recessed inner-wall shutter slots (strictly inside hopper walls!)
  for (const side of [-1, 1] as const) {
    const gusset = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.44, 0.46), chassisDarkMat);
    gusset.position.set(side * 0.4, 2.12, 3.34);
    gusset.rotation.x = -0.22;
    chipperChuteGroup.add(gusset);

    // Recessed inner-wall steel slot pocket where blades tuck cleanly out of sight
    const slotHousing = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 2.14), chassisDarkMat);
    slotHousing.position.set(side * 0.96, 1.65, 1.3);
    chipperChuteGroup.add(slotHousing);

    const railCap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 2.16), hazardYellowMat);
    railCap.position.set(side * 0.95, 1.9, 1.3);
    chipperChuteGroup.add(railCap);
  }

  mergeStaticChildren(chipperChuteGroup, { castShadow: false, receiveShadow: true });
  woodChipperGroup.add(chipperChuteGroup);

  // Merge static sub-meshes of compactorPaddle into minimal draw calls
  mergeStaticChildren(compactorPaddle, { castShadow: false, receiveShadow: true });

  // Merge static solid body parts while keeping dynamic subtrees and animated light lenses intact
  const dynamicSkipObjects = new Set<THREE.Object3D>([
    armMount,
    compactorPaddle,
    hopperFillMesh,
    beaconPivot,
    woodChipperGroup,
    ...boostFlameMeshes,
  ]);
  for (let i = 0; i < headlightSpots.length; i++) {
    dynamicSkipObjects.add(headlightSpots[i]);
    if (headlightSpots[i].target) {
      dynamicSkipObjects.add(headlightSpots[i].target);
    }
  }
  const dynamicLightMats = new Set<THREE.Material>([
    ...reverseLightMats,
    ...brakeLightMats,
    ...headlightMats,
  ]);

  mergeStaticChildren(bodyGroup, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) => {
      if (dynamicSkipObjects.has(obj)) return true;
      if (
        obj instanceof THREE.Mesh &&
        !Array.isArray(obj.material) &&
        dynamicLightMats.has(obj.material)
      ) {
        return true;
      }
      return false;
    },
  });

  // =========================================================
  // 3B. STAGED VISUAL DAMAGE DECALS (SCUFFS, DENTS, SCORCH & CRACKS)
  // =========================================================
  const damageSmokeAnchor = new THREE.Object3D();
  damageSmokeAnchor.name = 'TruckDamageSmokeAnchor';
  damageSmokeAnchor.position.set(0, 1.45, -2.55);
  bodyGroup.add(damageSmokeAnchor);

  const scuffCharcoalMat = makeFlatMat(0x1f2329, { roughness: 0.94, metalness: 0.08 });
  const scrapeMetalMat = makeFlatMat(0x6e7782, { roughness: 0.48, metalness: 0.62 });
  const scorchBlackMat = makeFlatMat(0x111317, { roughness: 0.98, metalness: 0.04 });
  const crackGlassMat = makeFlatMat(0xd6ecff, {
    roughness: 0.25,
    metalness: 0.15,
    emissive: 0x89b4d8,
    emissiveIntensity: 0.35,
  });

  const addDamagePatch = (
    parent: THREE.Group,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    rot: [number, number, number] = [0, 0, 0],
  ): void => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.set(rot[0], rot[1], rot[2]);
    m.castShadow = false;
    m.receiveShadow = false;
    parent.add(m);
  };

  // Stage 1 (HP < 75%): dark charcoal scuff strips, bent bumper scrape plates & side-panel dents
  const damageStage1 = new THREE.Group();
  damageStage1.name = 'TruckDamageStage1';
  damageStage1.visible = false;

  // Front bumper scrape plates & tilted bumper scuff
  addDamagePatch(damageStage1, new THREE.BoxGeometry(0.68, 0.16, 0.05), scrapeMetalMat, [-0.62, 0.75, -3.31], [0.05, 0.08, -0.14]);
  addDamagePatch(damageStage1, new THREE.BoxGeometry(0.56, 0.13, 0.05), scuffCharcoalMat, [0.58, 0.69, -3.31], [-0.04, -0.06, 0.12]);
  addDamagePatch(damageStage1, new THREE.BoxGeometry(0.82, 0.09, 0.04), scuffCharcoalMat, [-0.15, 1.02, -3.12], [0, 0, 0.07]);
  addDamagePatch(damageStage1, new THREE.BoxGeometry(0.44, 0.07, 0.04), scrapeMetalMat, [0.46, 1.62, -3.12], [0, 0, -0.18]);

  // Cab door scuffs & dents (both flanks)
  for (const side of [-1, 1] as const) {
    addDamagePatch(
      damageStage1,
      new THREE.BoxGeometry(0.04, 0.14, 0.86),
      scuffCharcoalMat,
      [side * 1.15, 1.32, -2.18],
      [0.12 * side, 0, 0],
    );
    addDamagePatch(
      damageStage1,
      new THREE.BoxGeometry(0.04, 0.22, 0.42),
      scrapeMetalMat,
      [side * 1.155, 1.54, -2.62],
      [-0.18 * side, 0, 0],
    );
    // Hopper flank dents & scuff streaks (positioned cleanly between vertical ribs)
    addDamagePatch(
      damageStage1,
      new THREE.BoxGeometry(0.04, 0.18, 0.62),
      scuffCharcoalMat,
      [side * 1.205, 1.68, 0.0],
      [0.2 * side, 0, 0],
    );
    addDamagePatch(
      damageStage1,
      new THREE.BoxGeometry(0.04, 0.14, 0.58),
      scrapeMetalMat,
      [side * 1.205, 2.04, 1.62],
      [-0.16 * side, 0, 0],
    );
    addDamagePatch(
      damageStage1,
      new THREE.BoxGeometry(0.04, 0.16, 0.54),
      scuffCharcoalMat,
      [side * 1.205, 1.48, 2.42],
      [0.14 * side, 0, 0],
    );
  }
  // Rear tailgate scuff visible from follow camera
  addDamagePatch(damageStage1, new THREE.BoxGeometry(0.76, 0.14, 0.04), scuffCharcoalMat, [-0.42, 1.66, 3.12], [0, 0, 0.12]);
  addDamagePatch(damageStage1, new THREE.BoxGeometry(0.48, 0.1, 0.04), scrapeMetalMat, [0.54, 1.42, 3.12], [0, 0, -0.15]);

  mergeStaticChildren(damageStage1, { castShadow: false, receiveShadow: false });
  bodyGroup.add(damageStage1);

  // Stage 2 (HP < 45%): heavier dark burn/scorch marks, crooked grille crack bars & cracked windshield streaks
  const damageStage2 = new THREE.Group();
  damageStage2.name = 'TruckDamageStage2';
  damageStage2.visible = false;

  // Heavy hood/nose burn & scorch marks
  addDamagePatch(damageStage2, new THREE.BoxGeometry(1.18, 0.34, 0.045), scorchBlackMat, [-0.08, 1.68, -3.125], [0, 0, -0.05]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.72, 0.26, 0.05), scorchBlackMat, [0.45, 1.15, -3.13], [0, 0, 0.18]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.86, 0.22, 0.06), scorchBlackMat, [0.05, 0.74, -3.315], [0.08, 0.04, -0.09]);

  // Crooked grille crack bars
  addDamagePatch(damageStage2, new THREE.BoxGeometry(1.18, 0.065, 0.07), scuffCharcoalMat, [-0.06, 1.32, -3.16], [0, 0.06, -0.26]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.84, 0.055, 0.07), scrapeMetalMat, [0.18, 1.21, -3.165], [0, -0.05, 0.34]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.54, 0.05, 0.065), scorchBlackMat, [-0.32, 1.44, -3.155], [0, 0, 0.42]);

  // Cracked windshield streaks across front glass
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.68, 0.028, 0.03), crackGlassMat, [-0.36, 2.26, -3.005], [-0.06, 0, 0.54]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.52, 0.024, 0.03), crackGlassMat, [-0.18, 2.34, -3.01], [-0.06, 0, -0.46]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.44, 0.022, 0.03), crackGlassMat, [-0.52, 2.15, -3.00], [-0.06, 0, -0.24]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.58, 0.026, 0.03), crackGlassMat, [0.42, 2.22, -3.005], [-0.06, 0, -0.62]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.36, 0.022, 0.03), crackGlassMat, [0.56, 2.34, -3.01], [-0.06, 0, 0.32]);

  // Side cab & hopper heavy scorch patches
  for (const side of [-1, 1] as const) {
    addDamagePatch(
      damageStage2,
      new THREE.BoxGeometry(0.045, 0.32, 0.72),
      scorchBlackMat,
      [side * 1.158, 1.46, -1.86],
      [-0.08 * side, 0, 0],
    );
    addDamagePatch(
      damageStage2,
      new THREE.BoxGeometry(0.045, 0.36, 0.74),
      scorchBlackMat,
      [side * 1.21, 1.84, 0.78],
      [0.14 * side, 0, 0],
    );
    addDamagePatch(
      damageStage2,
      new THREE.BoxGeometry(0.045, 0.28, 0.64),
      scorchBlackMat,
      [side * 1.21, 2.18, 2.38],
      [-0.18 * side, 0, 0],
    );
  }
  // Rear heavy scorch & bent dent plate visible from chase cam
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.92, 0.32, 0.045), scorchBlackMat, [0.18, 1.88, 3.125], [0, 0, -0.09]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.64, 0.16, 0.05), scuffCharcoalMat, [-0.56, 1.32, 3.13], [0, 0, 0.22]);

  mergeStaticChildren(damageStage2, { castShadow: false, receiveShadow: false });
  bodyGroup.add(damageStage2);

  // =========================================================
  // 4. FOUR CHUNKY WHEELS [FL, FR, RL, RR] + FRONT STEER PIVOTS
  // =========================================================
  const wheelRadius = 0.52;
  const trackHalf = 1.18;
  const frontZ = -2.05;
  const rearZ = 1.75;

  const flPivot = new THREE.Group();
  flPivot.name = 'FrontLeftSteerPivot';
  flPivot.position.set(-trackHalf, wheelRadius, frontZ);
  root.add(flPivot);

  const frPivot = new THREE.Group();
  frPivot.name = 'FrontRightSteerPivot';
  frPivot.position.set(trackHalf, wheelRadius, frontZ);
  root.add(frPivot);

  const flWheel = createWheel(tyreMat, lugMat, rimMat, hubMat, -1);
  flWheel.name = 'WheelFL';
  flPivot.add(flWheel);

  const frWheel = createWheel(tyreMat, lugMat, rimMat, hubMat, 1);
  frWheel.name = 'WheelFR';
  frPivot.add(frWheel);

  const rlWheel = createWheel(tyreMat, lugMat, rimMat, hubMat, -1);
  rlWheel.name = 'WheelRL';
  rlWheel.position.set(-trackHalf, wheelRadius, rearZ);
  root.add(rlWheel);

  const rrWheel = createWheel(tyreMat, lugMat, rimMat, hubMat, 1);
  rrWheel.name = 'WheelRR';
  rrWheel.position.set(trackHalf, wheelRadius, rearZ);
  root.add(rrWheel);

  const wheelMeshes: THREE.Object3D[] = [flWheel, frWheel, rlWheel, rrWheel];
  const frontSteerPivots: THREE.Object3D[] = [flPivot, frPivot];

  // =========================================================
  // 5. GROUNDED CONTACT BLOB SHADOW PLANE
  // =========================================================
  const contactShadowTex = getContactShadowTexture();
  const contactShadowGeo = new THREE.PlaneGeometry(3.1, 6.9);
  contactShadowGeo.rotateX(-Math.PI / 2);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    color: contactShadowTex ? 0xffffff : 0x0a0e18,
    map: contactShadowTex,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const contactShadowMesh = new THREE.Mesh(contactShadowGeo, contactShadowMat);
  contactShadowMesh.name = 'TruckContactShadow';
  contactShadowMesh.position.set(0, 0.04, 0);
  contactShadowMesh.castShadow = false;
  contactShadowMesh.receiveShadow = false;
  root.add(contactShadowMesh);

  return {
    root,
    bodyGroup,
    armMount,
    hopperDropLocal,
    compactorPaddle,
    hopperFillMesh,
    wheelMeshes,
    frontSteerPivots,
    beaconPivot,
    reverseLightMats,
    brakeLightMats,
    exhaustLocal,
    boostFlameMeshes,
    headlightMats,
    headlightSpots,
    woodChipperGroup,
    chipperLeftDrum,
    chipperRightDrum,
  };
}
