import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeStaticChildren } from '../utils/optimize';
import { getAsphaltTexture, getFootpathTexture } from '../utils/textures';
import {
  getCommercialWallTexture,
  getRoofTexture,
  mergeTexturedChildren,
} from './textures';
import {
  Area51AlienPlanetInfo,
  Area51HangarInfo,
  Area51Info,
  Area51LaserGateSpawn,
  BuildingDoorway,
  COLLISION_GROUPS,
  DestructibleSpawn,
  HousePlot,
  ParkedCarSpawn,
  PoliceStationInfo,
  PondZoneInfo,
  RoadNode,
  RoadSegment,
  SuburbLayout,
  TipZoneInfo,
} from '../types';

const ROAD_WIDTH = 12;
const EARTH_WORLD_HALF_EXTENT = 185;

const ALIEN_PLANET_CENTER_X = 0;
const ALIEN_PLANET_CENTER_Z = -560;
const ALIEN_PLANET_HALF_EXTENT = 84;

const STATIC_COLLISION_MASK =
  COLLISION_GROUPS.TRUCK |
  COLLISION_GROUPS.PROP |
  COLLISION_GROUPS.LOCAL |
  COLLISION_GROUPS.RUBBISH |
  COLLISION_GROUPS.VEHICLE |
  COLLISION_GROUPS.DEBRIS;

// ============================================================================
// Deterministic PRNG & Procedural Canvas Textures (Cached)
// ============================================================================

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function flatMat(
  color: number,
  roughness = 0.82,
  metalness = 0.06,
  opts?: {
    emissive?: number;
    emissiveIntensity?: number;
    map?: THREE.Texture | null;
    transparent?: boolean;
    opacity?: number;
    side?: THREE.Side;
  }
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
    emissive: opts?.emissive ?? 0x000000,
    emissiveIntensity: opts?.emissiveIntensity ?? 0,
    map: opts?.map ?? undefined,
    transparent: opts?.transparent ?? false,
    opacity: opts?.opacity ?? 1,
    side: opts?.side ?? THREE.FrontSide,
  });
}

const area51TexCache = new Map<string, THREE.CanvasTexture>();

function createCanvas(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  return { canvas, ctx };
}

function getDesertSandTexture(repeatX: number, repeatY: number): THREE.CanvasTexture | null {
  const key = `a51_desert_sand_${repeatX}_${repeatY}`;
  const cached = area51TexCache.get(key);
  if (cached) return cached;
  const bundle = createCanvas(512, 512);
  if (!bundle) return null;
  const { canvas, ctx } = bundle;
  const rand = mulberry32(51001);

  ctx.fillStyle = '#c88c58';
  ctx.fillRect(0, 0, 512, 512);

  // Wind-rippled Nevada ochre & terracotta dust dunes
  for (let i = 0; i < 42; i++) {
    const y = rand() * 512;
    const h = 8 + rand() * 20;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(216, 158, 102, 0.24)' : 'rgba(168, 106, 62, 0.2)';
    ctx.fillRect(0, y, 512, h);
  }
  for (let i = 0; i < 65; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const rx = 20 + rand() * 48;
    const ry = 8 + rand() * 18;
    ctx.fillStyle = rand() > 0.48 ? 'rgba(230, 178, 122, 0.14)' : 'rgba(150, 92, 54, 0.14)';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Fine desert grit & red pebbles
  const grit = ['#b67846', '#d8a06a', '#a8693b', '#e2b17c', '#985c34'];
  for (let i = 0; i < 7000; i++) {
    ctx.fillStyle = grit[(rand() * grit.length) | 0];
    ctx.fillRect(rand() * 512, rand() * 512, 1.5 + rand() * 2.2, 1.5 + rand() * 1.8);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  area51TexCache.set(key, tex);
  return tex;
}

function getAlienRegolithTexture(repeatX: number, repeatY: number): THREE.CanvasTexture | null {
  const key = `a51_alien_regolith_${repeatX}_${repeatY}`;
  const cached = area51TexCache.get(key);
  if (cached) return cached;
  const bundle = createCanvas(512, 512);
  if (!bundle) return null;
  const { canvas, ctx } = bundle;
  const rand = mulberry32(99009);

  // Deep twilight indigo/violet-slate alien soil
  ctx.fillStyle = '#241c3d';
  ctx.fillRect(0, 0, 512, 512);

  // Mottled extraterrestrial basalt dust patches
  for (let i = 0; i < 70; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 16 + rand() * 44;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(54, 40, 88, 0.34)' : 'rgba(22, 16, 42, 0.34)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle bioluminescent cyan & magenta mineral veins/cracks
  ctx.lineCap = 'round';
  for (let i = 0; i < 24; i++) {
    let x = rand() * 512;
    let y = rand() * 512;
    const cyan = rand() > 0.42;
    ctx.strokeStyle = cyan ? 'rgba(34, 240, 255, 0.24)' : 'rgba(217, 70, 239, 0.22)';
    ctx.lineWidth = 1.6 + rand() * 1.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 4; s++) {
      x += (rand() - 0.5) * 46;
      y += (rand() - 0.5) * 46;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Fine violet-obsidian regolith speckles & glowing dust flecks
  const flecks = ['#1a1330', '#312654', '#3f306b', '#2b2048', '#22d3ee', '#e879f9'];
  for (let i = 0; i < 5600; i++) {
    const pick = rand() < 0.96 ? (rand() * 4) | 0 : 4 + ((rand() * 2) | 0);
    ctx.fillStyle = flecks[pick];
    const sz = pick >= 4 ? 1.8 : 1.5 + rand() * 2.0;
    ctx.fillRect(rand() * 512, rand() * 512, sz, sz);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  area51TexCache.set(key, tex);
  return tex;
}

function getSignTexture(
  key: string,
  title: string,
  subtitle: string,
  bgHex: string,
  borderHex: string,
  titleHex: string,
  subHex: string
): THREE.CanvasTexture | null {
  const cached = area51TexCache.get(key);
  if (cached) return cached;
  const bundle = createCanvas(512, 160);
  if (!bundle) return null;
  const { canvas, ctx } = bundle;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 512, 160);

  // Hazard corner ticks
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 496, 144);

  ctx.fillStyle = titleHex;
  ctx.font = 'bold 38px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 256, subtitle ? 64 : 82, 468);

  if (subtitle) {
    ctx.fillStyle = subHex;
    ctx.font = 'bold 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText(subtitle, 256, 118, 468);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  area51TexCache.set(key, tex);
  return tex;
}

function getHazardStripeTexture(key: string, colorA: string, colorB: string, repeatX = 4, repeatY = 1): THREE.CanvasTexture | null {
  const texKey = `${key}_${repeatX}_${repeatY}`;
  const cached = area51TexCache.get(texKey);
  if (cached) return cached;
  const bundle = createCanvas(256, 256);
  if (!bundle) return null;
  const { canvas, ctx } = bundle;

  ctx.fillStyle = colorA;
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = colorB;
  for (let i = -256; i < 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 32, 0);
    ctx.lineTo(i + 32 - 256, 256);
    ctx.lineTo(i - 256, 256);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  area51TexCache.set(texKey, tex);
  return tex;
}

// ============================================================================
// Physics & Clearance Helpers
// ============================================================================

interface BoxZone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function addStaticBoxCollider(
  world: CANNON.World,
  groundMaterial: CANNON.Material,
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number
): void {
  const body = new CANNON.Body({
    mass: 0,
    type: CANNON.Body.STATIC,
    material: groundMaterial,
    shape: new CANNON.Box(new CANNON.Vec3(w / 2, h / 2, d / 2)),
    position: new CANNON.Vec3(cx, cy, cz),
    collisionFilterGroup: COLLISION_GROUPS.STATIC,
    collisionFilterMask: STATIC_COLLISION_MASK,
  });
  world.addBody(body);
}

// ============================================================================
// Main Clean-Slate Sector 51 + Planet Xenon-9 World Builder
// ============================================================================

export function createArea51World(
  scene: THREE.Scene,
  world: CANNON.World,
  groundMaterial: CANNON.Material
): SuburbLayout {
  const staticGroundGroup = new THREE.Group();
  staticGroundGroup.name = 'Area51StaticGround';
  const staticCastersGroup = new THREE.Group();
  staticCastersGroup.name = 'Area51StaticCasters';
  const alienPlanetGroup = new THREE.Group();
  alienPlanetGroup.name = 'PlanetXenon9Group';

  // 1. Infinite flat physics ground plane at y = 0 (covers Earth AND Planet Xenon-9 cleanly!)
  const groundBody = new CANNON.Body({
    mass: 0,
    material: groundMaterial,
    shape: new CANNON.Plane(),
    collisionFilterGroup: COLLISION_GROUPS.GROUND,
    collisionFilterMask: -1,
  });
  groundBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(groundBody);

  // ============================================================================
  // Clearance Registry — Mathematically prevents ANY prop/lamp/rock/cactus on roads or pads!
  // ============================================================================
  const reservedBoxes: BoxZone[] = [];
  const reserveRect = (minX: number, maxX: number, minZ: number, maxZ: number): void => {
    reservedBoxes.push({
      minX: Math.min(minX, maxX),
      maxX: Math.max(minX, maxX),
      minZ: Math.min(minZ, maxZ),
      maxZ: Math.max(minZ, maxZ),
    });
  };
  const reserveCenter = (cx: number, cz: number, w: number, d: number): void => {
    reserveRect(cx - w / 2, cx + w / 2, cz - d / 2, cz + d / 2);
  };
  const isTooCloseToAnyRoadOrPad = (x: number, z: number, margin = 1.6): boolean => {
    for (let i = 0; i < reservedBoxes.length; i++) {
      const b = reservedBoxes[i];
      if (
        x >= b.minX - margin &&
        x <= b.maxX + margin &&
        z >= b.minZ - margin &&
        z <= b.maxZ + margin
      ) {
        return true;
      }
    }
    return false;
  };

  // ============================================================================
  // 2. Earth Desert Terrain Floor (stops well before z = -340 so Planet Xenon-9 is isolated!)
  // ============================================================================
  const desertTex = getDesertSandTexture(32, 32);
  const desertGround = new THREE.Mesh(
    new THREE.PlaneGeometry(720, 660),
    new THREE.MeshStandardMaterial({
      color: desertTex ? 0xffffff : 0xc88c58,
      map: desertTex ?? undefined,
      roughness: 0.96,
      metalness: 0.0,
      flatShading: true,
    })
  );
  desertGround.rotation.x = -Math.PI / 2;
  desertGround.position.set(0, -0.025, -10); // z spans -340..+320
  desertGround.receiveShadow = true;
  desertGround.userData.noMerge = true;
  staticGroundGroup.add(desertGround);

  // Clean concrete tarmac apron across the Fenced Classified Facility floor (subtle military slab)
  const baseSlabTex = getFootpathTexture(26, 16);
  const baseConcreteApron = new THREE.Mesh(
    new THREE.PlaneGeometry(294, 182),
    new THREE.MeshStandardMaterial({
      color: 0xa69d8a,
      map: baseSlabTex ?? undefined,
      roughness: 0.94,
      metalness: 0.02,
      flatShading: true,
    })
  );
  baseConcreteApron.rotation.x = -Math.PI / 2;
  baseConcreteApron.position.set(0, -0.008, -92);
  baseConcreteApron.receiveShadow = true;
  baseConcreteApron.userData.noMerge = true;
  staticGroundGroup.add(baseConcreteApron);

  // ============================================================================
  // 3. Earth Road Network (12m wide everywhere, clean tarmac + runway dashes + kerbs)
  // ============================================================================
  const roadSegments: RoadSegment[] = [];
  const asphaltNS = getAsphaltTexture(1.5, 16);
  const asphaltEW = getAsphaltTexture(16, 1.5);
  const kerbMat = flatMat(0x9a9488, 0.88, 0.04);
  const dashMat = flatMat(0xf4d35e, 0.72, 0.05);
  const edgeLineMat = flatMat(0xe8e6dc, 0.76, 0.04);

  const addRoadStrip = (
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    width = ROAD_WIDTH,
    recordSegment = true,
    withDashes = true
  ): void => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.1) return;
    const isNS = Math.abs(dz) >= Math.abs(dx);
    const cx = (x1 + x2) / 2;
    const cz = (z1 + z2) / 2;
    const halfW = width / 2;

    if (recordSegment) {
      roadSegments.push({ x1, z1, x2, z2, width });
    }

    // Reserve road footprint + 0.8m kerb shoulder
    if (isNS) {
      reserveRect(cx - halfW - 0.8, cx + halfW + 0.8, Math.min(z1, z2) - halfW, Math.max(z1, z2) + halfW);
    } else {
      reserveRect(Math.min(x1, x2) - halfW, Math.max(x1, x2) + halfW, cz - halfW - 0.8, cz + halfW + 0.8);
    }

    const totalLen = len + width; // clean intersection overlap
    const wX = isNS ? width : totalLen;
    const wZ = isNS ? totalLen : width;

    const roadMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: isNS ? (asphaltNS ?? undefined) : (asphaltEW ?? undefined),
      roughness: 0.9,
      metalness: 0.04,
      flatShading: true,
    });
    const slab = new THREE.Mesh(new THREE.PlaneGeometry(wX, wZ), roadMat);
    slab.rotation.x = -Math.PI / 2;
    slab.position.set(cx, isNS ? 0.014 : 0.012, cz);
    slab.receiveShadow = true;
    slab.userData.noMerge = true;
    staticGroundGroup.add(slab);

    // Subtle kerb edges along outer border of road
    const kerbThickness = 0.36;
    if (isNS) {
      for (const side of [-1, 1] as const) {
        const line = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.016, len - 2), edgeLineMat);
        line.position.set(cx + side * (halfW - 0.55), 0.02, cz);
        staticGroundGroup.add(line);
      }
      if (withDashes) {
        const startZ = Math.min(z1, z2) + 8;
        const endZ = Math.max(z1, z2) - 8;
        for (let z = startZ; z <= endZ; z += 7.5) {
          const dash = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.018, 3.4), dashMat);
          dash.position.set(cx, 0.022, z);
          staticGroundGroup.add(dash);
        }
      }
    } else {
      for (const side of [-1, 1] as const) {
        const line = new THREE.Mesh(new THREE.BoxGeometry(len - 2, 0.016, 0.16), edgeLineMat);
        line.position.set(cx, 0.02, cz + side * (halfW - 0.55));
        staticGroundGroup.add(line);
      }
      if (withDashes) {
        const startX = Math.min(x1, x2) + 8;
        const endX = Math.max(x1, x2) - 8;
        for (let x = startX; x <= endX; x += 7.5) {
          const dash = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.018, 0.22), dashMat);
          dash.position.set(x, 0.022, cz);
          staticGroundGroup.add(dash);
        }
      }
    }
    void kerbThickness;
  };

  // --- A. Outer Desert Military Town Roads (UNFENCED!) ---
  addRoadStrip(0, 0, 0, 114); // Main N-S Spine (Outer Town half)
  addRoadStrip(-80, 26, -80, 114); // West Town Ave
  addRoadStrip(80, 26, 80, 114); // East Town Ave
  addRoadStrip(-80, 26, 80, 26); // Outer Frontage Rd (Conspiracy Nutters along north verge z=+18)
  addRoadStrip(-80, 70, 80, 70); // Mid Town Ave
  addRoadStrip(-80, 114, 80, 114); // South Civic Blvd

  // --- B. Classified Secure Facility Roads (FENCED!) ---
  addRoadStrip(0, 0, 0, -162); // Central Runway Blvd
  addRoadStrip(-86, -26, -86, -162); // West Hangar Taxiway
  addRoadStrip(86, -26, 86, -162); // East Hangar Taxiway
  addRoadStrip(-124, -26, 124, -26); // South Security Concourse
  addRoadStrip(-124, -92, 124, -92); // Mid Research Concourse
  addRoadStrip(-124, -162, 124, -162); // North Experimental Concourse

  // --- C. Clean Paved Spurs & Driveways to Hangars / Pads (visual + reserved!) ---
  const addPavedApron = (cx: number, cz: number, w: number, d: number, color = 0x5c6169, y = 0.011): void => {
    reserveCenter(cx, cz, w, d);
    const padTex = getFootpathTexture(Math.max(1, Math.round(w / 10)), Math.max(1, Math.round(d / 10)));
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({
        color,
        map: padTex ?? undefined,
        roughness: 0.9,
        metalness: 0.04,
        flatShading: true,
      })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(cx, y, cz);
    mesh.receiveShadow = true;
    mesh.userData.noMerge = true;
    staticGroundGroup.add(mesh);
  };

  // Hangar 18 through-runway apron (connects z=-26 through (-46,-58) to z=-92)
  addPavedApron(-46, -59, 16, 66, 0x5a6068, 0.016);
  // Hangar 51 Stargate driveway (connects z=-26 cleanly into Hangar 51 to z=-68)
  addPavedApron(46, -47, 16, 44, 0x5a6068, 0.016);
  // Hangar 23 Energy Weapons Lab driveway & test floor (connects z=-92 into Hangar 23)
  addPavedApron(-46, -119, 18, 56, 0x565c64, 0.016);
  // Singularity Reactor courtyard & approach from z=-92
  addPavedApron(46, -117, 24, 52, 0x3b364d, 0.016);
  // Anti-Gravity Test Pad expanded concrete plaza (24m x 24m centered at (0, -58))
  addPavedApron(0, -58, 24, 24, 0x676f79, 0.018);
  // Spurs to outer tarmac pads
  addPavedApron(-101, -58, 30, 12, 0x5a6068, 0.015); // Smuggler Drop spur
  addPavedApron(-101, -128, 30, 12, 0x5a6068, 0.015); // Launch Pad spur
  addPavedApron(101, -128, 30, 12, 0x5a6068, 0.015); // Bio-Lab Containment spur

  // ============================================================================
  // 4. Road Navigation Graph (Earth ONLY — ZERO nodes on Planet Xenon-9!)
  // ============================================================================
  const roadNodes: RoadNode[] = [];
  const addNode = (x: number, z: number): number => {
    const id = roadNodes.length;
    roadNodes.push({ id, x, z, neighbors: [] });
    return id;
  };
  const linkNodes = (a: number, b: number): void => {
    if (!roadNodes[a].neighbors.includes(b)) roadNodes[a].neighbors.push(b);
    if (!roadNodes[b].neighbors.includes(a)) roadNodes[b].neighbors.push(a);
  };

  // Outer Town 3x3 grid intersections
  const nSW_F = addNode(-80, 26);
  const nSC_F = addNode(0, 26);
  const nSE_F = addNode(80, 26);
  const nSW_M = addNode(-80, 70);
  const nSC_M = addNode(0, 70);
  const nSE_M = addNode(80, 70);
  const nSW_S = addNode(-80, 114);
  const nSC_S = addNode(0, 114);
  const nSE_S = addNode(80, 114);

  linkNodes(nSW_F, nSC_F); linkNodes(nSC_F, nSE_F);
  linkNodes(nSW_M, nSC_M); linkNodes(nSC_M, nSE_M);
  linkNodes(nSW_S, nSC_S); linkNodes(nSC_S, nSE_S);
  linkNodes(nSW_F, nSW_M); linkNodes(nSW_M, nSW_S);
  linkNodes(nSC_F, nSC_M); linkNodes(nSC_M, nSC_S);
  linkNodes(nSE_F, nSE_M); linkNodes(nSE_M, nSE_S);

  // Classified Base 3x3 grid intersections (linked at checkpoint x=0)
  const nBW_S = addNode(-86, -26);
  const nBC_S = addNode(0, -26);
  const nBE_S = addNode(86, -26);
  const nBW_M = addNode(-86, -92);
  const nBC_M = addNode(0, -92);
  const nBE_M = addNode(86, -92);
  const nBW_N = addNode(-86, -162);
  const nBC_N = addNode(0, -162);
  const nBE_N = addNode(86, -162);

  linkNodes(nSC_F, nBC_S); // Main checkpoint spine
  linkNodes(nBW_S, nBC_S); linkNodes(nBC_S, nBE_S);
  linkNodes(nBW_M, nBC_M); linkNodes(nBC_M, nBE_M);
  linkNodes(nBW_N, nBC_N); linkNodes(nBC_N, nBE_N);
  linkNodes(nBW_S, nBW_M); linkNodes(nBW_M, nBW_N);
  linkNodes(nBC_S, nBC_M); linkNodes(nBC_M, nBC_N);
  linkNodes(nBE_S, nBE_M); linkNodes(nBE_M, nBE_N);

  // ============================================================================
  // 5. Doorways, Destructibles & Parked Cars Lists
  // ============================================================================
  const destructibleSpawns: DestructibleSpawn[] = [];
  const parkedCarSpawns: ParkedCarSpawn[] = [];
  const doorways: BuildingDoorway[] = [];

  const registerDoorway = (dw: BuildingDoorway, padY = 0.03): void => {
    doorways.push(dw);
    // Clean subtle illuminated threshold mat at entryPos
    const matMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 0.04, 1.15),
      flatMat(0xfacc15, 0.6, 0.1, { emissive: 0xfacc15, emissiveIntensity: 0.18 })
    );
    matMesh.position.set(dw.entryPos.x, padY, dw.entryPos.z);
    matMesh.rotation.y = dw.exitYaw;
    matMesh.receiveShadow = true;
    staticGroundGroup.add(matMesh);
  };

  // ============================================================================
  // 6. 14 Military Barracks Houses (ALL in Outer Town — ZERO radar towers, ZERO craters!)
  // ============================================================================
  interface BarracksSpec {
    kerbX: number;
    kerbZ: number;
    lotNormal: [number, number, number];
    wallColor: number;
    roofColor: number;
    width: number;
    depth: number;
    height: number;
  }

  const BARRACKS_PALETTE: ReadonlyArray<[number, number]> = [
    [0xd4c5a1, 0x5c5346], // Desert khaki / dark olive
    [0xc8b896, 0x4b5345], // Sand tan / military green
    [0xdfd0ae, 0x6b5b49], // Sun-bleached stucco / rust-brown
    [0xcfc1a3, 0x3e4640], // Warm sandstone / charcoal slate
  ];

  const BARRACKS_SPECS: BarracksSpec[] = [
    // West Ave Outer (kerbX = -86, lotNormal = [-1, 0, 0]): z = 40, 58, 84, 102
    { kerbX: -86, kerbZ: 40, lotNormal: [-1, 0, 0], wallColor: BARRACKS_PALETTE[0][0], roofColor: BARRACKS_PALETTE[0][1], width: 9.8, depth: 8.2, height: 4.3 },
    { kerbX: -86, kerbZ: 58, lotNormal: [-1, 0, 0], wallColor: BARRACKS_PALETTE[1][0], roofColor: BARRACKS_PALETTE[1][1], width: 9.8, depth: 8.2, height: 4.4 },
    { kerbX: -86, kerbZ: 84, lotNormal: [-1, 0, 0], wallColor: BARRACKS_PALETTE[2][0], roofColor: BARRACKS_PALETTE[2][1], width: 9.8, depth: 8.2, height: 4.3 },
    { kerbX: -86, kerbZ: 102, lotNormal: [-1, 0, 0], wallColor: BARRACKS_PALETTE[3][0], roofColor: BARRACKS_PALETTE[3][1], width: 9.8, depth: 8.2, height: 4.4 },
    // East Ave Outer (kerbX = +86, lotNormal = [1, 0, 0]): z = 40, 58, 84, 102
    { kerbX: 86, kerbZ: 40, lotNormal: [1, 0, 0], wallColor: BARRACKS_PALETTE[1][0], roofColor: BARRACKS_PALETTE[1][1], width: 9.8, depth: 8.2, height: 4.3 },
    { kerbX: 86, kerbZ: 58, lotNormal: [1, 0, 0], wallColor: BARRACKS_PALETTE[2][0], roofColor: BARRACKS_PALETTE[2][1], width: 9.8, depth: 8.2, height: 4.4 },
    { kerbX: 86, kerbZ: 84, lotNormal: [1, 0, 0], wallColor: BARRACKS_PALETTE[3][0], roofColor: BARRACKS_PALETTE[3][1], width: 9.8, depth: 8.2, height: 4.3 },
    { kerbX: 86, kerbZ: 102, lotNormal: [1, 0, 0], wallColor: BARRACKS_PALETTE[0][0], roofColor: BARRACKS_PALETTE[0][1], width: 9.8, depth: 8.2, height: 4.4 },
    // West Inner Block (kerbX = -74, lotNormal = [1,0,0] at z=46,92; kerbX = -6, lotNormal = [-1,0,0] at z=46,92)
    { kerbX: -74, kerbZ: 46, lotNormal: [1, 0, 0], wallColor: BARRACKS_PALETTE[2][0], roofColor: BARRACKS_PALETTE[2][1], width: 9.8, depth: 8.2, height: 4.4 },
    { kerbX: -74, kerbZ: 92, lotNormal: [1, 0, 0], wallColor: BARRACKS_PALETTE[0][0], roofColor: BARRACKS_PALETTE[0][1], width: 9.8, depth: 8.2, height: 4.3 },
    { kerbX: -6, kerbZ: 46, lotNormal: [-1, 0, 0], wallColor: BARRACKS_PALETTE[3][0], roofColor: BARRACKS_PALETTE[3][1], width: 9.8, depth: 8.2, height: 4.4 },
    { kerbX: -6, kerbZ: 92, lotNormal: [-1, 0, 0], wallColor: BARRACKS_PALETTE[1][0], roofColor: BARRACKS_PALETTE[1][1], width: 9.8, depth: 8.2, height: 4.3 },
    // East Inner South Block (kerbX = +6, lotNormal = [1,0,0] at z=92; kerbX = +74, lotNormal = [-1,0,0] at z=92)
    { kerbX: 6, kerbZ: 92, lotNormal: [1, 0, 0], wallColor: BARRACKS_PALETTE[0][0], roofColor: BARRACKS_PALETTE[0][1], width: 9.8, depth: 8.2, height: 4.4 },
    { kerbX: 74, kerbZ: 92, lotNormal: [-1, 0, 0], wallColor: BARRACKS_PALETTE[2][0], roofColor: BARRACKS_PALETTE[2][1], width: 9.8, depth: 8.2, height: 4.3 },
  ];

  const houses: HousePlot[] = [];
  const gravelLotMat = flatMat(0xbba07a, 0.94, 0.02);
  const drivewayMat = flatMat(0x9a9c99, 0.88, 0.04);

  for (let i = 0; i < BARRACKS_SPECS.length; i++) {
    const spec = BARRACKS_SPECS[i];
    const lotNormal = new THREE.Vector3(spec.lotNormal[0], 0, spec.lotNormal[2]).normalize();
    const streetTangent = new THREE.Vector3(lotNormal.z, 0, -lotNormal.x);
    const kerbPos = new THREE.Vector3(spec.kerbX, 0, spec.kerbZ);
    const lawnCenter = kerbPos.clone().addScaledVector(lotNormal, 5.2);
    const housePos = kerbPos.clone().addScaledVector(lotNormal, 13.5);
    const drivewayPos = kerbPos.clone().addScaledVector(lotNormal, 3.0);

    // Note: DestructiblesManager places front door on local -Z, so houseYaw = atan2(lotNormal.x, lotNormal.z)
    // faces the house front door cleanly toward -lotNormal (the street)!
    const houseYaw = Math.atan2(lotNormal.x, lotNormal.z);
    const exitYaw = Math.atan2(-lotNormal.x, -lotNormal.z);

    // Reserve entire barracks lot (front yard + house footprint) so NO lamps/cacti/rocks overlap!
    const lotCenter = kerbPos.clone().addScaledVector(lotNormal, 10.0);
    reserveCenter(lotCenter.x, lotCenter.z, 20.5, 16.5);

    // Neat desert gravel front yard pad & concrete driveway
    const yardPad = new THREE.Mesh(new THREE.BoxGeometry(13.6, 0.03, 9.6), gravelLotMat);
    yardPad.position.copy(kerbPos).addScaledVector(lotNormal, 6.2);
    yardPad.position.y = 0.01;
    yardPad.rotation.y = houseYaw;
    yardPad.receiveShadow = true;
    staticGroundGroup.add(yardPad);

    const driveway = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.04, 10.6), drivewayMat);
    driveway.position
      .copy(kerbPos)
      .addScaledVector(lotNormal, 5.4)
      .addScaledVector(streetTangent, 3.6);
    driveway.position.y = 0.02;
    driveway.rotation.y = houseYaw;
    driveway.receiveShadow = true;
    staticGroundGroup.add(driveway);

    houses.push({
      index: i,
      kerbPos,
      lotNormal,
      streetTangent,
      lawnCenter,
      lawnRadius: 5.5,
      housePos,
      drivewayPos,
      color: spec.wallColor,
      roofColor: spec.roofColor,
      width: spec.width,
      depth: spec.depth,
      height: spec.height,
      yaw: houseYaw,
    });

    destructibleSpawns.push({
      kind: 'house',
      x: housePos.x,
      z: housePos.z,
      yaw: houseYaw,
      houseIndex: i,
      width: spec.width,
      depth: spec.depth,
      height: spec.height,
      color: spec.wallColor,
      roofColor: spec.roofColor,
    });

    // Front doorway cleanly outside the front wall (-lotNormal side)
    const frontOffset = spec.depth / 2 + 2.2;
    const entryX = housePos.x + streetTangent.x * -0.6 - lotNormal.x * frontOffset;
    const entryZ = housePos.z + streetTangent.z * -0.6 - lotNormal.z * frontOffset;
    registerDoorway(
      {
        id: `house_${i}`,
        kind: 'house',
        label: `Barracks #${i + 1}`,
        entryPos: new THREE.Vector3(entryX, 0, entryZ),
        exitYaw,
        houseIndex: i,
        seed: 5100 + (i + 1) * 37,
      },
      0.028
    );

    // Optional parked military jeep/sedan neatly in alternating driveways
    if (i % 3 === 0) {
      const carPos = kerbPos
        .clone()
        .addScaledVector(lotNormal, 4.6)
        .addScaledVector(streetTangent, 3.6);
      parkedCarSpawns.push({
        x: carPos.x,
        z: carPos.z,
        yaw: exitYaw,
        color: i % 2 === 0 ? 0x556b4f : 0xc2b280,
      });
    }
  }

  // ============================================================================
  // 7. Outer Town Facilities (PX & Fuel Depot, Military Brig, Motor Pool, Disposal Pit)
  // ============================================================================

  // --- 7A. PX & Fuel Depot (East Inner North block: centered x=+40, z=+44, facing South) ---
  const servoZone: TipZoneInfo = {
    center: new THREE.Vector3(40, 0, 58),
    radius: 11,
  };
  {
    const pxGroup = new THREE.Group();
    const pxGround = new THREE.Group();

    // Concrete forecourt connecting to Mid Town Ave (z = 70, edge z = 64)
    addPavedApron(40, 51, 34, 28, 0x737982, 0.015);

    const wallMat = flatMat(0xd5cbb4, 0.84, 0.04, {
      map: getCommercialWallTexture(3, 1.5),
    });
    const trimOliveMat = flatMat(0x4a5544, 0.72, 0.14);
    const roofMat = flatMat(0x3b4248, 0.8, 0.12, {
      map: getRoofTexture('corrugated', 4, 2),
    });
    const canopyMat = flatMat(0xd97706, 0.56, 0.22);
    const pillarMat = flatMat(0x374151, 0.5, 0.45);
    const glassMat = flatMat(0x60a5fa, 0.18, 0.28);

    // Main PX Building (x: 29..51, z: 37.5..48.5)
    const mainBody = new THREE.Mesh(new THREE.BoxGeometry(22, 5.6, 11), wallMat);
    mainBody.position.set(40, 2.8, 43);
    mainBody.castShadow = true;
    mainBody.receiveShadow = true;
    pxGroup.add(mainBody);

    const fascia = new THREE.Mesh(new THREE.BoxGeometry(22.6, 1.1, 11.6), trimOliveMat);
    fascia.position.set(40, 5.75, 43);
    pxGroup.add(fascia);

    const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(21.6, 0.28, 10.6), roofMat);
    roofDeck.position.set(40, 6.42, 43);
    pxGroup.add(roofDeck);

    // Storefront glass windows + central recessed door frame (facing South +Z at z = 48.5)
    for (const wx of [34, 46]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.2, 0.18), glassMat);
      win.position.set(wx, 2.35, 48.52);
      pxGroup.add(win);
    }
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.7, 0.24), pillarMat);
    doorFrame.position.set(40, 1.35, 48.52);
    const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.3, 0.28), glassMat);
    doorGlass.position.set(40, 1.35, 48.54);
    pxGroup.add(doorFrame, doorGlass);

    // Glowing PX & Fuel Sign
    const pxSignTex = getSignTexture(
      'px_sign',
      'SECTOR 51 PX & FUEL',
      'PIES • ICED COFFEE • JET FUEL',
      '#1e293b',
      '#f59e0b',
      '#fde047',
      '#f8fafc'
    );
    const pxSign = new THREE.Mesh(
      new THREE.BoxGeometry(11.5, 2.1, 0.3),
      new THREE.MeshBasicMaterial({ map: pxSignTex ?? undefined, color: pxSignTex ? 0xffffff : 0xfacc15 })
    );
    pxSign.position.set(40, 6.8, 48.7);
    pxSign.userData.noMerge = true;
    staticCastersGroup.add(pxSign);

    addStaticBoxCollider(world, groundMaterial, 40, 3.0, 43, 22, 6.0, 11);

    // Glowing Fuel Canopy cleanly over the 3 pumps at (33, 57), (40, 57), (47, 57)
    const canopyRoof = new THREE.Mesh(new THREE.BoxGeometry(22.4, 0.9, 7.2), canopyMat);
    canopyRoof.position.set(40, 5.55, 57);
    canopyRoof.castShadow = true;
    pxGroup.add(canopyRoof);

    const canopyUnderGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(20.6, 5.6),
      new THREE.MeshBasicMaterial({ color: 0xfff8dc, side: THREE.DoubleSide })
    );
    canopyUnderGlow.rotation.x = Math.PI / 2;
    canopyUnderGlow.position.set(40, 5.08, 57);
    canopyUnderGlow.userData.noMerge = true;
    staticCastersGroup.add(canopyUnderGlow);

    // 4 slender outer canopy corner pillars (far clear of pumps & driving lanes!)
    for (const cx of [29.6, 50.4]) {
      for (const cz of [54.0, 60.0]) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.56, 5.2, 0.56), pillarMat);
        col.position.set(cx, 2.6, cz);
        pxGroup.add(col);
        addStaticBoxCollider(world, groundMaterial, cx, 2.6, cz, 0.6, 5.2, 0.6);
      }
    }

    // Concrete pump islands under each of the 3 fuel pumps
    for (const fx of [33, 40, 47]) {
      const island = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 2.8), kerbMat);
      island.position.set(fx, 0.07, 57);
      pxGround.add(island);
      destructibleSpawns.push({
        kind: 'fuel_pump',
        x: fx,
        z: 57,
        yaw: 0,
      });
    }

    mergeTexturedChildren(pxGroup, { castShadow: true, receiveShadow: true });
    mergeStaticChildren(pxGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(pxGroup);
    staticGroundGroup.add(pxGround);

    registerDoorway(
      {
        id: 'servo',
        kind: 'servo',
        label: 'Area 51 PX & Fuel Depot',
        entryPos: new THREE.Vector3(40, 0, 50.5),
        exitYaw: 0,
        seed: 51901,
      },
      0.03
    );
  }

  // --- 7B. Military Brig / Police Station (x = -42, z = +134, facing North -Z) ---
  const policeStation: PoliceStationInfo = {
    center: new THREE.Vector3(-42, 0, 134),
    cellSpawnPos: new THREE.Vector3(-42, 0.9, 134),
    truckOutsidePos: new THREE.Vector3(-42, 0.05, 114),
    truckOutsideYaw: Math.PI / 2,
    cellBounds: { minX: -48, maxX: -36, minZ: 129, maxZ: 139 },
  };
  {
    // Concrete compound apron connecting cleanly to South Civic Blvd (z = 114, edge z = 120)
    addPavedApron(-42, 135, 34, 30, 0x777e86, 0.015);

    const brigGroup = new THREE.Group();
    const brigWallMat = flatMat(0x6e7366, 0.84, 0.05, {
      map: getCommercialWallTexture(3, 1.5),
    });
    const darkOliveMat = flatMat(0x363f35, 0.72, 0.14);
    const goldMat = flatMat(0xfacc15, 0.45, 0.28);
    const roofMat = flatMat(0x2f353b, 0.82, 0.12, {
      map: getRoofTexture('corrugated', 3, 2),
    });

    // IMPORTANT: Keep cellBounds (x: -48..-36, z: 129..139) 100% open for JailbreakController!
    // Build West Wing (x: -56..-49), East Wing (x: -35..-28), and South Command Wing (z: 140..147) cleanly around it.
    const westWing = new THREE.Mesh(new THREE.BoxGeometry(7.0, 5.4, 13.0), brigWallMat);
    westWing.position.set(-52.5, 2.7, 134.5);
    const eastWing = new THREE.Mesh(new THREE.BoxGeometry(7.0, 5.4, 13.0), brigWallMat);
    eastWing.position.set(-31.5, 2.7, 134.5);
    const southWing = new THREE.Mesh(new THREE.BoxGeometry(28.0, 6.4, 7.0), brigWallMat);
    southWing.position.set(-42, 3.2, 143.5);
    const southRoof = new THREE.Mesh(new THREE.BoxGeometry(28.4, 0.4, 7.4), roofMat);
    southRoof.position.set(-42, 6.6, 143.5);
    const trimBand = new THREE.Mesh(new THREE.BoxGeometry(28.5, 0.55, 7.5), darkOliveMat);
    trimBand.position.set(-42, 5.8, 143.5);
    const goldStripe = new THREE.Mesh(new THREE.BoxGeometry(28.6, 0.24, 7.6), goldMat);
    goldStripe.position.set(-42, 5.2, 143.5);

    // Front North Reception Portico Arch (at z = 127.0, clear of cellBounds z >= 129!)
    for (const px of [-48.2, -35.8]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(1.1, 4.8, 1.1), darkOliveMat);
      col.position.set(px, 2.4, 127.0);
      brigGroup.add(col);
      addStaticBoxCollider(world, groundMaterial, px, 2.4, 127.0, 1.1, 4.8, 1.1);
    }
    const porticoHeader = new THREE.Mesh(new THREE.BoxGeometry(14.0, 1.3, 2.2), darkOliveMat);
    porticoHeader.position.set(-42, 5.1, 127.0);
    brigGroup.add(westWing, eastWing, southWing, southRoof, trimBand, goldStripe, porticoHeader);

    addStaticBoxCollider(world, groundMaterial, -52.5, 2.7, 134.5, 7.0, 5.4, 13.0);
    addStaticBoxCollider(world, groundMaterial, -31.5, 2.7, 134.5, 7.0, 5.4, 13.0);
    addStaticBoxCollider(world, groundMaterial, -42, 3.2, 143.5, 28.0, 6.4, 7.0);

    // Illuminated Military Brig Sign facing North (-Z)
    const brigSignTex = getSignTexture(
      'brig_sign',
      'MILITARY BRIG • MP HQ',
      'DETENTION & SECURITY',
      '#1c2620',
      '#facc15',
      '#facc15',
      '#e2e8f0'
    );
    const brigSign = new THREE.Mesh(
      new THREE.BoxGeometry(11.6, 1.9, 0.3),
      new THREE.MeshBasicMaterial({ map: brigSignTex ?? undefined, color: brigSignTex ? 0xffffff : 0xfacc15 })
    );
    brigSign.position.set(-42, 6.2, 126.0);
    brigSign.rotation.y = Math.PI;
    brigSign.userData.noMerge = true;
    staticCastersGroup.add(brigSign);

    mergeTexturedChildren(brigGroup, { castShadow: true, receiveShadow: true });
    mergeStaticChildren(brigGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(brigGroup);

    registerDoorway(
      {
        id: 'police_lobby',
        kind: 'police_lobby',
        label: 'Military Brig Lobby',
        entryPos: new THREE.Vector3(-42, 0, 125.5),
        exitYaw: Math.PI,
        seed: 51902,
      },
      0.03
    );
  }

  // --- 7C. Council Motor Pool (`depotZone` + `depot` doorway, x = +18, z = +134) ---
  const depotZone: TipZoneInfo = {
    center: new THREE.Vector3(18, 0, 126),
    radius: 9.5,
  };
  {
    addPavedApron(18, 132, 30, 26, 0x6f767f, 0.015);

    const depotGroup = new THREE.Group();
    const wallMat = flatMat(0x7c8274, 0.84, 0.05, {
      map: getCommercialWallTexture(3, 1.5),
    });
    const trimMat = flatMat(0x3a4339, 0.72, 0.14);
    const roofMat = flatMat(0x32383e, 0.8, 0.14, {
      map: getRoofTexture('corrugated', 4, 2),
    });
    const rollerMat = flatMat(0x4b5563, 0.65, 0.28);

    // Main Workshop Building (x: 7..29, z: 131..141)
    const workshop = new THREE.Mesh(new THREE.BoxGeometry(22.0, 6.4, 10.0), wallMat);
    workshop.position.set(18, 3.2, 136);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(22.8, 0.45, 10.8), roofMat);
    roof.position.set(18, 6.6, 136);
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(22.5, 0.85, 10.5), trimMat);
    fascia.position.set(18, 6.0, 136);

    // Twin Service Bay Roller Doors on North facade (z = 130.9)
    for (const bx of [12.5, 19.5]) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(5.2, 4.2, 0.24), rollerMat);
      door.position.set(bx, 2.1, 130.95);
      depotGroup.add(door);
    }
    // Right-side Personnel Entry Door at x = 27, z = 130.95
    const persDoor = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.5, 0.24), trimMat);
    persDoor.position.set(27, 1.25, 130.95);
    const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.22, 1.6), trimMat);
    porchRoof.position.set(27, 2.85, 130.2);

    depotGroup.add(workshop, roof, fascia, persDoor, porchRoof);
    addStaticBoxCollider(world, groundMaterial, 18, 3.2, 136, 22.0, 6.4, 10.0);

    // Hazard parking outline for truck spawn bay
    const hazardTex = getHazardStripeTexture('depot_hazard', '#facc15', '#1f2937', 6, 1);
    const bayStrip = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 1.0),
      new THREE.MeshBasicMaterial({ map: hazardTex ?? undefined, color: hazardTex ? 0xffffff : 0xfacc15 })
    );
    bayStrip.rotation.x = -Math.PI / 2;
    bayStrip.position.set(18, 0.024, 120.6);
    bayStrip.userData.noMerge = true;
    staticGroundGroup.add(bayStrip);

    // Illuminated Motor Pool Sign facing North (-Z)
    const depotSignTex = getSignTexture(
      'depot_sign',
      'MOTOR POOL • COUNCIL DEPOT',
      'REPAIRS • UPGRADES • SHIFT HQ',
      '#1e293b',
      '#38bdf8',
      '#38bdf8',
      '#f8fafc'
    );
    const depotSign = new THREE.Mesh(
      new THREE.BoxGeometry(12.4, 2.0, 0.3),
      new THREE.MeshBasicMaterial({ map: depotSignTex ?? undefined, color: depotSignTex ? 0xffffff : 0x38bdf8 })
    );
    depotSign.position.set(18, 7.6, 130.8);
    depotSign.rotation.y = Math.PI;
    depotSign.userData.noMerge = true;
    staticCastersGroup.add(depotSign);

    mergeTexturedChildren(depotGroup, { castShadow: true, receiveShadow: true });
    mergeStaticChildren(depotGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(depotGroup);

    registerDoorway(
      {
        id: 'council_depot',
        kind: 'depot',
        label: 'Area 51 Motor Pool',
        entryPos: new THREE.Vector3(27, 0, 127.5),
        exitYaw: Math.PI,
        seed: 51903,
      },
      0.03
    );
  }

  // --- 7D. Classified Disposal Pit (`tipZone`, x = +58, z = +134) ---
  const tipZone: TipZoneInfo = {
    center: new THREE.Vector3(58, 0, 129),
    radius: 10.5,
  };
  {
    addPavedApron(58, 133, 28, 28, 0x5c6168, 0.015);

    const tipGroup = new THREE.Group();
    const concreteWallMat = flatMat(0x646b73, 0.88, 0.06);
    const steelMat = flatMat(0x2d343c, 0.52, 0.48);

    // Three-sided concrete blast bunker walls (open North at z = 120 for clean drive-in!)
    const westWall = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3.6, 19.0), concreteWallMat);
    westWall.position.set(45.2, 1.8, 135.0);
    const eastWall = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3.6, 19.0), concreteWallMat);
    eastWall.position.set(70.8, 1.8, 135.0);
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(27.0, 4.4, 1.6), concreteWallMat);
    backWall.position.set(58, 2.2, 144.2);
    tipGroup.add(westWall, eastWall, backWall);

    addStaticBoxCollider(world, groundMaterial, 45.2, 1.8, 135.0, 1.4, 3.6, 19.0);
    addStaticBoxCollider(world, groundMaterial, 70.8, 1.8, 135.0, 1.4, 3.6, 19.0);
    addStaticBoxCollider(world, groundMaterial, 58, 2.2, 144.2, 27.0, 4.4, 1.6);

    // Glowing Radioactive Disposal Pit Grate at (58, 136)
    const pitGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(18.0, 10.0),
      new THREE.MeshBasicMaterial({ color: 0x22c55e })
    );
    pitGlow.rotation.x = -Math.PI / 2;
    pitGlow.position.set(58, 0.028, 136.5);
    pitGlow.userData.noMerge = true;
    staticGroundGroup.add(pitGlow);

    // Overhead Steel Gantry at z = 124 (clearance y = 6.8m)
    for (const gx of [46.5, 69.5]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.85, 7.4, 0.85), steelMat);
      col.position.set(gx, 3.7, 124);
      tipGroup.add(col);
      addStaticBoxCollider(world, groundMaterial, gx, 3.7, 124, 0.9, 7.4, 0.9);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(24.2, 1.1, 1.1), steelMat);
    beam.position.set(58, 7.2, 124);
    tipGroup.add(beam);

    const tipSignTex = getSignTexture(
      'tip_sign',
      'CLASSIFIED DISPOSAL PIT',
      'DUMP WASTE HERE • TIP ZONE',
      '#14291a',
      '#22c55e',
      '#4ade80',
      '#fef08a'
    );
    const tipSign = new THREE.Mesh(
      new THREE.BoxGeometry(14.0, 2.2, 0.34),
      new THREE.MeshBasicMaterial({ map: tipSignTex ?? undefined, color: tipSignTex ? 0xffffff : 0x4ade80 })
    );
    tipSign.position.set(58, 7.4, 123.3);
    tipSign.rotation.y = Math.PI;
    tipSign.userData.noMerge = true;
    staticCastersGroup.add(tipSign);

    const hazardTex = getHazardStripeTexture('tip_hazard', '#facc15', '#18181b', 8, 1);
    const entryStripe = new THREE.Mesh(
      new THREE.PlaneGeometry(21.0, 1.2),
      new THREE.MeshBasicMaterial({ map: hazardTex ?? undefined, color: hazardTex ? 0xffffff : 0xfacc15 })
    );
    entryStripe.rotation.x = -Math.PI / 2;
    entryStripe.position.set(58, 0.025, 123.8);
    entryStripe.userData.noMerge = true;
    staticGroundGroup.add(entryStripe);

    mergeStaticChildren(tipGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(tipGroup);
  }

  // ============================================================================
  // 8. Classified Secure Facility Perimeter Fence & Checkpoint (x: -148..+148, z: -184..0)
  //    CRITICAL: ZERO fence around Outer Town! South fence stops cleanly at ±14.2!
  // ============================================================================
  {
    const fenceGroup = new THREE.Group();
    const postMat = flatMat(0x525860, 0.52, 0.55);
    const railMat = flatMat(0x6b7280, 0.5, 0.55);
    const meshPanelMat = new THREE.MeshStandardMaterial({
      color: 0x9ca3af,
      roughness: 0.55,
      metalness: 0.5,
      transparent: true,
      opacity: 0.38,
      side: THREE.DoubleSide,
    });
    const wireMat = flatMat(0xcbd5e1, 0.4, 0.72);
    const signTex = getSignTexture(
      'top_secret_fence',
      'TOP SECRET • AREA 51',
      'RESTRICTED MILITARY ZONE',
      '#18181b',
      '#facc15',
      '#facc15',
      '#ef4444'
    );
    const signMat = new THREE.MeshBasicMaterial({
      map: signTex ?? undefined,
      color: signTex ? 0xffffff : 0xfacc15,
      side: THREE.DoubleSide,
    });

    const addFenceRun = (
      x1: number,
      z1: number,
      x2: number,
      z2: number,
      signFacingYaw: number,
      addSigns: boolean
    ): void => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const isXRun = Math.abs(dx) >= Math.abs(dz);
      const cx = (x1 + x2) / 2;
      const cz = (z1 + z2) / 2;

      // Solid physics box collider along entire fence run
      addStaticBoxCollider(
        world,
        groundMaterial,
        cx,
        2.3,
        cz,
        isXRun ? len : 0.75,
        4.6,
        isXRun ? 0.75 : len
      );
      reserveCenter(cx, cz, isXRun ? len : 3.2, isXRun ? 3.2 : len);

      // Translucent chain-link mesh sheet
      const panel = new THREE.Mesh(
        new THREE.PlaneGeometry(len, 3.6),
        meshPanelMat
      );
      panel.position.set(cx, 1.85, cz);
      if (!isXRun) panel.rotation.y = Math.PI / 2;
      panel.userData.noMerge = true;
      staticCastersGroup.add(panel);

      // Horizontal top/mid/bottom rails + 2 barbed-wire crown strands
      for (const ry of [0.25, 1.85, 3.65, 4.15, 4.48]) {
        const isWire = ry > 3.8;
        const rail = new THREE.Mesh(
          new THREE.BoxGeometry(isXRun ? len : (isWire ? 0.06 : 0.14), isWire ? 0.05 : 0.12, isXRun ? (isWire ? 0.06 : 0.14) : len),
          isWire ? wireMat : railMat
        );
        rail.position.set(cx, ry, cz);
        fenceGroup.add(rail);
      }

      // Steel fence posts every 8m (strictly clamped to endpoints so ZERO overhang!)
      const postCount = Math.max(2, Math.round(len / 8));
      for (let p = 0; p <= postCount; p++) {
        const t = p / postCount;
        const px = x1 + dx * t;
        const pz = z1 + dz * t;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.85, 0.22), postMat);
        post.position.set(px, 1.925, pz);
        fenceGroup.add(post);

        // Angled barbed-wire Y-arm atop post
        const yArm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.85, 0.12), postMat);
        yArm.position.set(px, 4.15, pz);
        if (isXRun) yArm.rotation.x = 0.32;
        else yArm.rotation.z = 0.32;
        fenceGroup.add(yArm);
      }

      // Periodic TOP SECRET • AREA 51 warning signs
      if (addSigns) {
        const signSpacing = 28;
        const count = Math.floor(len / signSpacing);
        for (let s = 1; s <= count; s++) {
          const t = s / (count + 1);
          const sx = x1 + dx * t;
          const sz = z1 + dz * t;
          const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.15), signMat);
          sign.position.set(
            sx + (isXRun ? 0 : Math.sin(signFacingYaw) * 0.22),
            2.35,
            sz + (isXRun ? Math.cos(signFacingYaw) * 0.22 : 0)
          );
          sign.rotation.y = signFacingYaw;
          sign.userData.noMerge = true;
          staticCastersGroup.add(sign);
        }
      }
    };

    // South wall z = 0: stops cleanly at x = -14.2 on West and starts cleanly at x = +14.2 on East!
    addFenceRun(-148, 0, -14.2, 0, 0, true);
    addFenceRun(14.2, 0, 148, 0, 0, true);
    // West wall x = -148: z = -184..0
    addFenceRun(-148, -184, -148, 0, -Math.PI / 2, true);
    // East wall x = +148: z = -184..0
    addFenceRun(148, -184, 148, 0, Math.PI / 2, true);
    // North wall z = -184: x = -148..+148
    addFenceRun(-148, -184, 148, -184, Math.PI, true);

    // Concrete terminal anchor bollards right at fence ends x = ±14.2 (0.9m clear of guard booths at ±13.3!)
    for (const bx of [-14.2, 14.2]) {
      const bollard = new THREE.Mesh(new THREE.BoxGeometry(0.65, 4.2, 0.65), flatMat(0xfacc15, 0.55, 0.15));
      bollard.position.set(bx, 2.1, 0);
      fenceGroup.add(bollard);
    }

    // --- Twin Detailed Checkpoint Guard Booths at x = -10.5 and x = +10.5 (w=5.6, d=4.4 => ±7.7..±13.3) ---
    reserveCenter(0, 0, 32, 12);
    const boothWallMat = flatMat(0x5b6355, 0.78, 0.1, {
      map: getCommercialWallTexture(2, 1),
    });
    const boothRoofMat = flatMat(0x2f363e, 0.6, 0.35);
    const boothGlassMat = flatMat(0x38bdf8, 0.16, 0.35);
    const gantrySteelMat = flatMat(0x262c34, 0.5, 0.52);
    const hazardYellowMat = flatMat(0xfacc15, 0.5, 0.2);

    for (const side of [-1, 1] as const) {
      const bx = side * 10.5;
      const boothBody = new THREE.Mesh(new THREE.BoxGeometry(5.6, 3.4, 4.4), boothWallMat);
      boothBody.position.set(bx, 1.7, 0);
      const boothPlinth = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.36, 4.7), flatMat(0x737982, 0.88));
      boothPlinth.position.set(bx, 0.18, 0);
      const boothRoof = new THREE.Mesh(new THREE.BoxGeometry(6.3, 0.42, 5.1), boothRoofMat);
      boothRoof.position.set(bx, 3.6, 0);
      const boothStripe = new THREE.Mesh(new THREE.BoxGeometry(5.72, 0.28, 4.52), hazardYellowMat);
      boothStripe.position.set(bx, 3.15, 0);

      // Panoramic observation windows facing road & south/north
      const winNS = new THREE.Mesh(new THREE.BoxGeometry(4.0, 1.15, 4.5), boothGlassMat);
      winNS.position.set(bx, 2.25, 0);
      const winRoad = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.15, 2.8), boothGlassMat);
      winRoad.position.set(bx - side * 2.82, 2.25, 0);

      fenceGroup.add(boothBody, boothPlinth, boothRoof, boothStripe, winNS, winRoad);
      addStaticBoxCollider(world, groundMaterial, bx, 1.9, 0, 5.6, 3.8, 4.4);

      // Gantry support tower rising cleanly from center of each booth roof
      const tower = new THREE.Mesh(new THREE.BoxGeometry(0.85, 3.8, 0.85), gantrySteelMat);
      tower.position.set(bx, 5.5, 0);
      fenceGroup.add(tower);
    }

    // Overhead Illuminated Checkpoint Gantry (clearance y = 6.6m across main N-S road!)
    const gantryBeam = new THREE.Mesh(new THREE.BoxGeometry(22.6, 1.15, 1.25), gantrySteelMat);
    gantryBeam.position.set(0, 7.15, 0);
    const gantryTrim = new THREE.Mesh(new THREE.BoxGeometry(22.8, 0.22, 1.32), hazardYellowMat);
    gantryTrim.position.set(0, 6.55, 0);
    fenceGroup.add(gantryBeam, gantryTrim);

    const gantrySignTex = getSignTexture(
      'checkpoint_gantry',
      'SECTOR 51 — CLEARANCE REQUIRED',
      'AUTHORIZED SANITATION & MILITARY VEHICLES ONLY',
      '#111827',
      '#facc15',
      '#facc15',
      '#38bdf8'
    );
    const gantrySignMat = new THREE.MeshBasicMaterial({
      map: gantrySignTex ?? undefined,
      color: gantrySignTex ? 0xffffff : 0xfacc15,
    });
    for (const zSide of [-1, 1] as const) {
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(16.8, 2.35), gantrySignMat);
      sign.position.set(0, 7.35, zSide * 0.7);
      if (zSide < 0) sign.rotation.y = Math.PI;
      sign.userData.noMerge = true;
      staticCastersGroup.add(sign);
    }

    mergeTexturedChildren(fenceGroup, { castShadow: true, receiveShadow: true });
    mergeStaticChildren(fenceGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(fenceGroup);
  }

  // ============================================================================
  // 9. 4 Corner Radar Watchtowers (far from every road & building!)
  // ============================================================================
  const cornerTowers: ReadonlyArray<[number, number, number]> = [
    [-136, -14, Math.PI * 0.25],
    [136, -14, -Math.PI * 0.25],
    [-136, -172, Math.PI * 0.75],
    [136, -172, -Math.PI * 0.75],
  ];
  for (const [tx, tz, tyaw] of cornerTowers) {
    reserveCenter(tx, tz, 11, 11);
    destructibleSpawns.push({
      kind: 'tower',
      towerStyle: 'radar_tower',
      x: tx,
      z: tz,
      yaw: tyaw,
    });
  }

  // ============================================================================
  // 10. Detailed MP Security Processing Bunker (`securityDropZone`: (32, 0, -18), radius 8.5)
  //     NO plain green cube, NO floating diamond!
  // ============================================================================
  const securityDropZone: TipZoneInfo = {
    center: new THREE.Vector3(32, 0, -18),
    radius: 8.5,
  };
  {
    // Striped concrete turnaround bay at (32, -18) connecting cleanly to South Security Concourse (z = -26)
    addPavedApron(32, -16, 20, 18, 0x676f79, 0.017);

    const mpGroup = new THREE.Group();
    const oliveConcreteMat = flatMat(0x556050, 0.82, 0.08, {
      map: getCommercialWallTexture(2, 1),
    });
    const darkSteelMat = flatMat(0x283038, 0.48, 0.52);
    const hazardMat = flatMat(0xfacc15, 0.5, 0.22);
    const obsGlassMat = flatMat(0x38bdf8, 0.16, 0.4);
    const dishMat = flatMat(0xd1d5db, 0.5, 0.35);

    // Main MP Security Processing Bunker centered at (32, -10) -> spans x: 26..38, z: -13..-7
    const bunkerBody = new THREE.Mesh(new THREE.BoxGeometry(12.0, 4.4, 6.0), oliveConcreteMat);
    bunkerBody.position.set(32, 2.2, -10);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.45, 6.6), flatMat(0x6b7280, 0.9));
    plinth.position.set(32, 0.225, -10);
    const roofParapet = new THREE.Mesh(new THREE.BoxGeometry(12.5, 0.55, 6.5), darkSteelMat);
    roofParapet.position.set(32, 4.65, -10);
    const hazardTrim = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.36, 6.2), hazardMat);
    hazardTrim.position.set(32, 4.15, -10);

    // Observation windows & recessed steel entry door facing South Security Concourse (-Z side at z = -13)
    const obsWindowL = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.25, 0.2), obsGlassMat);
    obsWindowL.position.set(28.6, 2.55, -13.02);
    const obsWindowR = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.25, 0.2), obsGlassMat);
    obsWindowR.position.set(35.4, 2.55, -13.02);
    const doorRecess = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.55, 0.3), darkSteelMat);
    doorRecess.position.set(32, 1.35, -12.95);
    const doorCanopy = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.24, 1.5), darkSteelMat);
    doorCanopy.position.set(32, 2.95, -13.6);

    // Rooftop comms dish + mast + twin floodlight stanchions
    const dishMast = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 2.2, 8), darkSteelMat);
    dishMast.position.set(35.5, 5.9, -10);
    const dishBowl = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.2, 0.45, 12), dishMat);
    dishBowl.position.set(35.5, 7.1, -10.3);
    dishBowl.rotation.x = -0.65;
    const dishFeed = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.85, 6), darkSteelMat);
    dishFeed.position.set(35.5, 7.35, -10.7);
    dishFeed.rotation.x = -0.65;

    mpGroup.add(
      bunkerBody,
      plinth,
      roofParapet,
      hazardTrim,
      obsWindowL,
      obsWindowR,
      doorRecess,
      doorCanopy,
      dishMast,
      dishBowl,
      dishFeed
    );

    // Twin illuminated rooftop floodlights
    const floodMat = new THREE.MeshBasicMaterial({ color: 0xfff7cc });
    for (const fx of [27.5, 36.5]) {
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.2, 0.24), darkSteelMat);
      pole.position.set(fx, 5.4, -12.6);
      mpGroup.add(pole);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.34, 0.32), floodMat);
      lamp.position.set(fx, 6.0, -12.8);
      lamp.userData.noMerge = true;
      staticCastersGroup.add(lamp);
    }

    // Solid physics collider for the MP Bunker
    addStaticBoxCollider(world, groundMaterial, 32, 2.4, -10, 12.2, 4.8, 6.2);

    // Illuminated facade sign + ground turnaround stencil `MP TURN-IN BAY`
    const mpSignTex = getSignTexture(
      'mp_turnin_sign',
      'MP SECURITY PROCESSING',
      'MP TURN-IN BAY • SNITCH REWARD',
      '#1e2923',
      '#facc15',
      '#facc15',
      '#86efac'
    );
    const mpSign = new THREE.Mesh(
      new THREE.BoxGeometry(9.6, 1.65, 0.28),
      new THREE.MeshBasicMaterial({ map: mpSignTex ?? undefined, color: mpSignTex ? 0xffffff : 0xfacc15 })
    );
    mpSign.position.set(32, 5.7, -13.15);
    mpSign.rotation.y = Math.PI;
    mpSign.userData.noMerge = true;
    staticCastersGroup.add(mpSign);

    const bayStencilTex = getSignTexture(
      'mp_bay_stencil',
      'MP TURN-IN BAY',
      'DROP SUSPECTS HERE',
      '#475569',
      '#facc15',
      '#facc15',
      '#f8fafc'
    );
    const bayStencil = new THREE.Mesh(
      new THREE.PlaneGeometry(11.0, 3.8),
      new THREE.MeshBasicMaterial({ map: bayStencilTex ?? undefined, color: bayStencilTex ? 0xffffff : 0xfacc15 })
    );
    bayStencil.rotation.x = -Math.PI / 2;
    bayStencil.rotation.z = Math.PI;
    bayStencil.position.set(32, 0.028, -18);
    bayStencil.userData.noMerge = true;
    staticGroundGroup.add(bayStencil);

    mergeTexturedChildren(mpGroup, { castShadow: true, receiveShadow: true });
    mergeStaticChildren(mpGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(mpGroup);
  }

  // ============================================================================
  // 11. 4 Iconic Classified Hangars / Research Labs (ALL with solid walls + solid roof colliders!)
  // ============================================================================
  const hangars: Area51HangarInfo[] = [];

  const buildArchedHangar = (opts: {
    id: string;
    label: string;
    signTitle: string;
    signSub: string;
    centerX: number;
    centerZ: number;
    width: number;
    length: number;
    closedNorthWall: boolean;
    accentColor: number;
    accentHex: string;
  }): void => {
    const { centerX, centerZ, width, length, closedNorthWall, accentColor, accentHex } = opts;
    reserveCenter(centerX, centerZ, width + 4, length + 4);

    const hg = new THREE.Group();
    const wallMat = flatMat(0x7c838b, 0.8, 0.22, {
      map: getCommercialWallTexture(4, 2),
    });
    const roofMat = flatMat(0x525a64, 0.72, 0.32, {
      map: getRoofTexture('corrugated', 5, 4),
    });
    const ribMat = flatMat(0x2f363e, 0.52, 0.55);
    const accentMat = flatMat(accentColor, 0.45, 0.28, {
      emissive: accentColor,
      emissiveIntensity: 0.32,
    });

    const wallH = 10.2;
    const wallT = 1.4;
    const halfW = width / 2;
    const halfL = length / 2;

    // Solid West & East structural walls
    for (const side of [-1, 1] as const) {
      const wx = centerX + side * (halfW - wallT / 2);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(wallT, wallH, length), wallMat);
      wall.position.set(wx, wallH / 2, centerZ);
      hg.add(wall);
      addStaticBoxCollider(world, groundMaterial, wx, wallH / 2, centerZ, wallT, wallH, length);

      // Exterior structural buttress ribs
      for (let z = centerZ - halfL + 3; z <= centerZ + halfL - 3; z += 6.5) {
        const buttress = new THREE.Mesh(new THREE.BoxGeometry(0.6, wallH + 0.4, 0.75), ribMat);
        buttress.position.set(centerX + side * (halfW + 0.2), wallH / 2 + 0.1, z);
        hg.add(buttress);
      }
    }

    // Optional solid North back wall (Hangar 51 Stargate & Hangar 23 Energy Weapons Lab!)
    if (closedNorthWall) {
      const nz = centerZ - halfL + wallT / 2;
      const northWall = new THREE.Mesh(new THREE.BoxGeometry(width, wallH + 2.2, wallT), wallMat);
      northWall.position.set(centerX, (wallH + 2.2) / 2, nz);
      hg.add(northWall);
      addStaticBoxCollider(world, groundMaterial, centerX, (wallH + 2.2) / 2, nz, width, wallH + 2.2, wallT);
    }

    // Arched stepped hangar roof (with SOLID roof box collider so Mech lands cleanly on top!)
    const lowerRoof = new THREE.Mesh(new THREE.BoxGeometry(width + 0.8, 1.4, length + 0.8), roofMat);
    lowerRoof.position.set(centerX, wallH + 0.7, centerZ);
    const midRoof = new THREE.Mesh(new THREE.BoxGeometry(width * 0.78, 1.25, length + 0.6), roofMat);
    midRoof.position.set(centerX, wallH + 1.9, centerZ);
    const crownRoof = new THREE.Mesh(new THREE.BoxGeometry(width * 0.46, 0.9, length + 0.4), ribMat);
    crownRoof.position.set(centerX, wallH + 2.85, centerZ);
    hg.add(lowerRoof, midRoof, crownRoof);

    // Solid roof physics slab (top at y = 12.6m)
    addStaticBoxCollider(world, groundMaterial, centerX, wallH + 1.2, centerZ, width + 0.6, 2.4, length + 0.6);

    // Glowing portal accent stripe above South entrance mouth
    const mouthTrim = new THREE.Mesh(new THREE.BoxGeometry(width + 0.6, 0.55, 0.65), accentMat);
    mouthTrim.position.set(centerX, wallH + 0.25, centerZ + halfL + 0.1);
    hg.add(mouthTrim);

    // Illuminated Hangar Sign facing South (+Z)
    const signTex = getSignTexture(
      `hangar_sign_${opts.id}`,
      opts.signTitle,
      opts.signSub,
      '#111827',
      accentHex,
      accentHex,
      '#f8fafc'
    );
    const sign = new THREE.Mesh(
      new THREE.BoxGeometry(17.5, 2.7, 0.36),
      new THREE.MeshBasicMaterial({ map: signTex ?? undefined, color: signTex ? 0xffffff : accentColor })
    );
    sign.position.set(centerX, wallH + 2.0, centerZ + halfL + 0.45);
    sign.userData.noMerge = true;
    staticCastersGroup.add(sign);

    mergeTexturedChildren(hg, { castShadow: true, receiveShadow: true });
    mergeStaticChildren(hg, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(hg);
  };

  // 11A. HANGAR 18 — UFO RECOVERY (-46, -58, 28 x 34, open South & North mouths)
  buildArchedHangar({
    id: 'hangar_18',
    label: 'Hangar 18 — UFO Recovery',
    signTitle: 'HANGAR 18 — UFO RECOVERY',
    signSub: 'PROTOTYPE SAUCER BAY • CLEARANCE OMEGA',
    centerX: -46,
    centerZ: -58,
    width: 28,
    length: 34,
    closedNorthWall: false,
    accentColor: 0x39ff14,
    accentHex: '#39ff14',
  });
  hangars.push({
    id: 'hangar_18',
    label: 'Hangar 18 — UFO Recovery',
    centerX: -46,
    centerZ: -58,
    width: 28,
    length: 34,
    roadAxis: 'z',
    ufoX: -46,
    ufoZ: -58,
  });

  // Illuminated Landing Cradle inside Hangar 18 at (-46, 0, -58) for the ONE Flyable UFO
  {
    const cradleRing = new THREE.Mesh(
      new THREE.RingGeometry(4.4, 5.2, 28),
      new THREE.MeshBasicMaterial({ color: 0x39ff14, side: THREE.DoubleSide })
    );
    cradleRing.rotation.x = -Math.PI / 2;
    cradleRing.position.set(-46, 0.032, -58);
    cradleRing.userData.noMerge = true;
    staticGroundGroup.add(cradleRing);

    const cradleInner = new THREE.Mesh(
      new THREE.RingGeometry(2.2, 2.55, 24),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, side: THREE.DoubleSide })
    );
    cradleInner.rotation.x = -Math.PI / 2;
    cradleInner.position.set(-46, 0.033, -58);
    cradleInner.userData.noMerge = true;
    staticGroundGroup.add(cradleInner);

    // Adjacent Alien Containment Lab Annex on Hangar 18's East wall (x: -32..-29.8, z: -62..-54)
    const annex = new THREE.Group();
    const annexBody = new THREE.Mesh(
      new THREE.BoxGeometry(2.2, 4.4, 8.0),
      flatMat(0x4b5563, 0.72, 0.25)
    );
    annexBody.position.set(-30.9, 2.2, -58);
    const annexTrim = new THREE.Mesh(
      new THREE.BoxGeometry(2.32, 0.35, 8.15),
      flatMat(0x39ff14, 0.4, 0.2, { emissive: 0x39ff14, emissiveIntensity: 0.45 })
    );
    annexTrim.position.set(-30.9, 4.2, -58);
    const annexDoor = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 2.6, 1.9),
      flatMat(0x1f2937, 0.45, 0.5)
    );
    annexDoor.position.set(-29.78, 1.3, -58);
    annex.add(annexBody, annexTrim, annexDoor);
    mergeStaticChildren(annex, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(annex);
    addStaticBoxCollider(world, groundMaterial, -30.9, 2.2, -58, 2.2, 4.4, 8.0);
    reserveCenter(-30, -58, 6, 10);

    registerDoorway(
      {
        id: 'alien_lab',
        kind: 'alien_lab',
        label: 'Alien Containment Lab',
        entryPos: new THREE.Vector3(-29, 0, -58),
        exitYaw: Math.PI / 2,
        seed: 51904,
      },
      0.03
    );
  }

  // 11B. HANGAR 51 — WORMHOLE DIVISION (STARGATE HANGAR, +46, -58, 28 x 34, closed North back wall!)
  buildArchedHangar({
    id: 'hangar_51',
    label: 'Hangar 51 — Wormhole Division',
    signTitle: 'HANGAR 51 — WORMHOLE DIVISION',
    signSub: 'INTERSTELLAR STARGATE PORTAL BAY',
    centerX: 46,
    centerZ: -58,
    width: 28,
    length: 34,
    closedNorthWall: true,
    accentColor: 0x00f5ff,
    accentHex: '#00f5ff',
  });
  hangars.push({
    id: 'hangar_51',
    label: 'Hangar 51 — Wormhole Division',
    centerX: 46,
    centerZ: -58,
    width: 28,
    length: 34,
    roadAxis: 'z',
    ufoX: 46,
    ufoZ: -58,
  });

  // Glowing cyan approach chevron guides leading straight into Stargate A at (46, 0, -64)
  for (let z = -34; z >= -58; z -= 6) {
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(5.5, 0.55),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff })
    );
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(46, 0.03, z);
    strip.userData.noMerge = true;
    staticGroundGroup.add(strip);
  }

  // 11C. HANGAR 23 — ENERGY WEAPONS LAB (-46, -128, 28 x 38, closed reinforced North wall!)
  buildArchedHangar({
    id: 'hangar_23',
    label: 'Hangar 23 — Energy Weapons Lab',
    signTitle: 'HANGAR 23 — ENERGY WEAPONS LAB',
    signSub: 'HIGH-OUTPUT PLASMA BEAM TEST RANGE',
    centerX: -46,
    centerZ: -128,
    width: 28,
    length: 38,
    closedNorthWall: true,
    accentColor: 0x10b981,
    accentHex: '#34d399',
  });
  hangars.push({
    id: 'hangar_23',
    label: 'Hangar 23 — Energy Weapons Lab',
    centerX: -46,
    centerZ: -128,
    width: 28,
    length: 38,
    roadAxis: 'z',
    ufoX: -46,
    ufoZ: -128,
  });

  // Shielded Target Plate inside Hangar 23 at (-46, 0, -143.5) behind energyBeamTargetPos (-46, 0, -141)
  {
    const targetGroup = new THREE.Group();
    const shieldMat = flatMat(0x283038, 0.45, 0.65);
    const scorchMat = flatMat(0x111827, 0.85, 0.2);
    const shieldPlate = new THREE.Mesh(new THREE.BoxGeometry(9.0, 5.2, 1.2), shieldMat);
    shieldPlate.position.set(-46, 2.6, -143.6);
    const scorchRing = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.0, 0.24, 16), scorchMat);
    scorchRing.rotation.x = Math.PI / 2;
    scorchRing.position.set(-46, 2.6, -142.9);
    targetGroup.add(shieldPlate, scorchRing);
    mergeStaticChildren(targetGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(targetGroup);

    const bullseye = new THREE.Mesh(
      new THREE.RingGeometry(1.2, 1.55, 18),
      new THREE.MeshBasicMaterial({ color: 0x00ff88, side: THREE.DoubleSide })
    );
    bullseye.position.set(-46, 2.6, -142.74);
    bullseye.userData.noMerge = true;
    staticCastersGroup.add(bullseye);
    addStaticBoxCollider(world, groundMaterial, -46, 2.6, -143.6, 9.0, 5.2, 1.2);
  }

  // 11D. SINGULARITY REACTOR — BLACK HOLE LAB (+46, -128) — Iconic Purple-Trimmed Containment Pavilion!
  {
    reserveCenter(46, -128, 30, 32);
    const bhGroup = new THREE.Group();
    const obsidianMat = flatMat(0x1f1d2e, 0.46, 0.58);
    const titaniumMat = flatMat(0x464b5e, 0.5, 0.55);
    const purpleGlowMat = new THREE.MeshBasicMaterial({ color: 0xc026d3 });
    const violetTrimMat = flatMat(0x9333ea, 0.35, 0.3, {
      emissive: 0x9333ea,
      emissiveIntensity: 0.65,
    });

    // Solid West (x=33.4), East (x=58.6), and North (z=-141.6) armored retaining walls
    const westWall = new THREE.Mesh(new THREE.BoxGeometry(1.6, 7.6, 26.0), obsidianMat);
    westWall.position.set(33.4, 3.8, -128.6);
    const eastWall = new THREE.Mesh(new THREE.BoxGeometry(1.6, 7.6, 26.0), obsidianMat);
    eastWall.position.set(58.6, 3.8, -128.6);
    const northWall = new THREE.Mesh(new THREE.BoxGeometry(26.8, 8.2, 1.6), obsidianMat);
    northWall.position.set(46, 4.1, -141.6);

    // Glowing horizontal purple containment bands along the retaining walls
    const westTrim = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.45, 26.2), violetTrimMat);
    westTrim.position.set(33.4, 6.8, -128.6);
    const eastTrim = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.45, 26.2), violetTrimMat);
    eastTrim.position.set(58.6, 6.8, -128.6);
    const northTrim = new THREE.Mesh(new THREE.BoxGeometry(27.0, 0.45, 1.78), violetTrimMat);
    northTrim.position.set(46, 7.2, -141.6);

    // Twin tall purple-glowing front entrance pylons framing the open South courtyard at z = -114.5
    for (const px of [34.0, 58.0]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(2.2, 11.8, 2.2), titaniumMat);
      pylon.position.set(px, 5.9, -114.5);
      const pylonStrip = new THREE.Mesh(new THREE.BoxGeometry(0.42, 10.6, 2.38), purpleGlowMat);
      pylonStrip.position.set(px, 5.9, -114.5);
      pylonStrip.userData.noMerge = true;
      staticCastersGroup.add(pylonStrip);

      const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), purpleGlowMat);
      orb.position.set(px, 12.6, -114.5);
      orb.userData.noMerge = true;
      staticCastersGroup.add(orb);

      bhGroup.add(pylon);
      addStaticBoxCollider(world, groundMaterial, px, 5.9, -114.5, 2.2, 11.8, 2.2);
    }

    // Overhead containment roof truss spanning across the pavilion (solid roof collider!)
    const canopyBridge = new THREE.Mesh(new THREE.BoxGeometry(27.2, 1.4, 3.2), titaniumMat);
    canopyBridge.position.set(46, 10.6, -114.5);
    const rearCanopy = new THREE.Mesh(new THREE.BoxGeometry(27.0, 1.2, 12.0), obsidianMat);
    rearCanopy.position.set(46, 8.8, -135.6);
    bhGroup.add(westWall, eastWall, northWall, westTrim, eastTrim, northTrim, canopyBridge, rearCanopy);

    addStaticBoxCollider(world, groundMaterial, 33.4, 3.8, -128.6, 1.6, 7.6, 26.0);
    addStaticBoxCollider(world, groundMaterial, 58.6, 3.8, -128.6, 1.6, 7.6, 26.0);
    addStaticBoxCollider(world, groundMaterial, 46, 4.1, -141.6, 26.8, 8.2, 1.6);
    addStaticBoxCollider(world, groundMaterial, 46, 8.8, -135.6, 27.0, 1.2, 12.0);
    addStaticBoxCollider(world, groundMaterial, 46, 10.6, -114.5, 27.2, 1.4, 3.2);

    // Bold Illuminated Overhead Sign `SINGULARITY REACTOR • BLACK HOLE LAB`
    const bhSignTex = getSignTexture(
      'bh_lab_sign',
      'SINGULARITY REACTOR • BLACK HOLE LAB',
      'CLASSIFIED COMPACTOR BLUEPRINTS INSIDE',
      '#160a26',
      '#d946ef',
      '#f0abfc',
      '#38bdf8'
    );
    const bhSign = new THREE.Mesh(
      new THREE.BoxGeometry(20.6, 2.8, 0.4),
      new THREE.MeshBasicMaterial({ map: bhSignTex ?? undefined, color: bhSignTex ? 0xffffff : 0xd946ef })
    );
    bhSign.position.set(46, 11.4, -112.8);
    bhSign.userData.noMerge = true;
    staticCastersGroup.add(bhSign);

    // Glowing purple floor chevrons leading straight from Mid Research Concourse (z=-92) to (46, -128)
    for (let z = -98; z >= -122; z -= 4.8) {
      const chev = new THREE.Mesh(
        new THREE.PlaneGeometry(5.6, 0.65),
        purpleGlowMat
      );
      chev.rotation.x = -Math.PI / 2;
      chev.position.set(46, 0.032, z);
      chev.userData.noMerge = true;
      staticGroundGroup.add(chev);
    }

    mergeStaticChildren(bhGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(bhGroup);
  }

  // ============================================================================
  // 12. Base Pads & Zones (Anti-Grav, Smuggler Drop, Launch Pad, Bio-Lab Containment)
  // ============================================================================

  // 12A. Anti-Gravity Test Pad markings on expanded 24x24 plaza at (0, -58)
  {
    const hazardRing = new THREE.Mesh(
      new THREE.RingGeometry(7.2, 8.2, 32),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, side: THREE.DoubleSide })
    );
    hazardRing.rotation.x = -Math.PI / 2;
    hazardRing.position.set(0, 0.028, -58);
    hazardRing.userData.noMerge = true;
    staticGroundGroup.add(hazardRing);
  }

  // 12B. Discreet Smuggler Drop-Off (`smuggleDropZone`: (-116, 0, -58), radius 9.0, ZERO blocking fences!)
  const smuggleDropZone: TipZoneInfo = {
    center: new THREE.Vector3(-116, 0, -58),
    radius: 9.0,
  };
  {
    addPavedApron(-116, -58, 20, 20, 0x5d646d, 0.016);
    const stencilTex = getSignTexture(
      'secret_drop_stencil',
      'SECRET DROP',
      'CONSPIRACY NUTTER SMUGGLE BAY',
      '#334155',
      '#f97316',
      '#fb923c',
      '#f8fafc'
    );
    const stencil = new THREE.Mesh(
      new THREE.PlaneGeometry(11.5, 4.0),
      new THREE.MeshBasicMaterial({ map: stencilTex ?? undefined, color: stencilTex ? 0xffffff : 0xf97316 })
    );
    stencil.rotation.x = -Math.PI / 2;
    stencil.rotation.z = Math.PI / 2;
    stencil.position.set(-116, 0.028, -58);
    stencil.userData.noMerge = true;
    staticGroundGroup.add(stencil);

    // Decorative cargo crates neatly tucked along the West edge (x = -126.5, zero road/zone obstruction!)
    const crateGroup = new THREE.Group();
    const crateMatA = flatMat(0x6b705c, 0.85, 0.08);
    const crateMatB = flatMat(0xa98467, 0.88, 0.05);
    const crates: ReadonlyArray<[number, number, number, number, number]> = [
      [-126.5, -52.5, 2.6, 2.0, 2.6],
      [-126.5, -56.0, 2.4, 2.6, 3.2],
      [-126.5, -62.5, 2.8, 2.2, 3.0],
      [-124.2, -65.0, 2.2, 1.6, 2.2],
    ];
    crates.forEach(([cx, cz, w, h, d], idx) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), idx % 2 === 0 ? crateMatA : crateMatB);
      m.position.set(cx, h / 2, cz);
      crateGroup.add(m);
      addStaticBoxCollider(world, groundMaterial, cx, h / 2, cz, w, h, d);
    });
    mergeStaticChildren(crateGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(crateGroup);
  }

  // 12C. Secret UFO Launch Pad (`launchPadZone`: (-116, 0, -128), radius 11.0)
  const launchPadZone: TipZoneInfo = {
    center: new THREE.Vector3(-116, 0, -128),
    radius: 11.0,
  };
  {
    addPavedApron(-116, -128, 26, 26, 0x4b5563, 0.017);

    const outerGlow = new THREE.Mesh(
      new THREE.RingGeometry(8.6, 9.6, 8),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, side: THREE.DoubleSide })
    );
    outerGlow.rotation.x = -Math.PI / 2;
    outerGlow.position.set(-116, 0.03, -128);
    outerGlow.userData.noMerge = true;
    staticGroundGroup.add(outerGlow);

    const innerGlow = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 4.9, 8),
      new THREE.MeshBasicMaterial({ color: 0x39ff14, side: THREE.DoubleSide })
    );
    innerGlow.rotation.x = -Math.PI / 2;
    innerGlow.position.set(-116, 0.031, -128);
    innerGlow.userData.noMerge = true;
    staticGroundGroup.add(innerGlow);

    // 4 Corner Launch Pad Beacon Pylons + Illuminated Sign on West edge
    const lpGroup = new THREE.Group();
    const steelMat = flatMat(0x28313b, 0.5, 0.5);
    const beaconMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff });
    for (const [bx, bz] of [
      [-127.5, -116.5],
      [-127.5, -139.5],
      [-104.5, -116.5],
      [-104.5, -139.5],
    ]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.9, 3.8, 0.9), steelMat);
      pylon.position.set(bx, 1.9, bz);
      lpGroup.add(pylon);
      addStaticBoxCollider(world, groundMaterial, bx, 1.9, bz, 0.9, 3.8, 0.9);
      const lamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.55, 0), beaconMat);
      lamp.position.set(bx, 4.2, bz);
      lamp.userData.noMerge = true;
      staticCastersGroup.add(lamp);
    }

    // Blast deflector + sign along West edge (x = -131)
    const deflector = new THREE.Mesh(new THREE.BoxGeometry(1.6, 4.5, 16.0), steelMat);
    deflector.position.set(-131.5, 2.25, -128);
    lpGroup.add(deflector);
    addStaticBoxCollider(world, groundMaterial, -131.5, 2.25, -128, 1.6, 4.5, 16.0);

    const lpSignTex = getSignTexture(
      'launch_pad_sign',
      'SECRET UFO LAUNCH PAD',
      'ROSWELL ALIEN EXTRACTION ZONE',
      '#0b1d26',
      '#00f5ff',
      '#00f5ff',
      '#39ff14'
    );
    const lpSign = new THREE.Mesh(
      new THREE.BoxGeometry(13.0, 2.1, 0.34),
      new THREE.MeshBasicMaterial({ map: lpSignTex ?? undefined, color: lpSignTex ? 0xffffff : 0x00f5ff })
    );
    lpSign.position.set(-130.5, 5.6, -128);
    lpSign.rotation.y = Math.PI / 2;
    lpSign.userData.noMerge = true;
    staticCastersGroup.add(lpSign);

    mergeStaticChildren(lpGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(lpGroup);
  }

  // 12D. Bio-Lab Containment Bunker (`containmentZone`: (+116, 0, -128), radius 11.0)
  const containmentZone: TipZoneInfo = {
    center: new THREE.Vector3(116, 0, -128),
    radius: 11.0,
  };
  {
    addPavedApron(116, -128, 26, 26, 0x5c636d, 0.017);

    const bioHazardTex = getHazardStripeTexture('bio_hazard', '#facc15', '#18181b', 6, 1);
    for (const side of [-1, 1] as const) {
      const stripe = new THREE.Mesh(
        new THREE.PlaneGeometry(18.0, 1.0),
        new THREE.MeshBasicMaterial({ map: bioHazardTex ?? undefined, color: bioHazardTex ? 0xffffff : 0xfacc15 })
      );
      stripe.rotation.x = -Math.PI / 2;
      stripe.position.set(116, 0.028, -128 + side * 10.5);
      stripe.userData.noMerge = true;
      staticGroundGroup.add(stripe);
    }

    // Hazmat Bunker Facade along East edge (x = +128..+136)
    const bioGroup = new THREE.Group();
    const bunkerMat = flatMat(0x78827a, 0.8, 0.12, {
      map: getCommercialWallTexture(3, 1.5),
    });
    const trimYellow = flatMat(0xfacc15, 0.5, 0.2);
    const steelMat = flatMat(0x2d3748, 0.5, 0.5);

    const bunker = new THREE.Mesh(new THREE.BoxGeometry(8.0, 6.2, 20.0), bunkerMat);
    bunker.position.set(132, 3.1, -128);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(8.3, 0.55, 20.3), trimYellow);
    trim.position.set(132, 5.8, -128);
    const airlock = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.6, 4.4), steelMat);
    airlock.position.set(127.9, 1.8, -128);
    bioGroup.add(bunker, trim, airlock);
    addStaticBoxCollider(world, groundMaterial, 132, 3.1, -128, 8.0, 6.2, 20.0);

    // Glowing green bio-containment cylinder tanks flanking the airlock
    const bioTankMat = new THREE.MeshBasicMaterial({ color: 0x39ff14 });
    for (const tz of [-134.5, -121.5]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 3.8, 12), bioTankMat);
      tank.position.set(127.4, 2.2, tz);
      tank.userData.noMerge = true;
      staticCastersGroup.add(tank);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.45, 12), steelMat);
      cap.position.set(127.4, 4.2, tz);
      bioGroup.add(cap);
    }

    const bioSignTex = getSignTexture(
      'bio_lab_sign',
      'BIO-LAB CONTAINMENT BUNKER',
      'HAZMAT SCIENTIST DROP-OFF',
      '#1e2618',
      '#facc15',
      '#facc15',
      '#39ff14'
    );
    const bioSign = new THREE.Mesh(
      new THREE.BoxGeometry(14.5, 2.1, 0.34),
      new THREE.MeshBasicMaterial({ map: bioSignTex ?? undefined, color: bioSignTex ? 0xffffff : 0xfacc15 })
    );
    bioSign.position.set(127.8, 7.2, -128);
    bioSign.rotation.y = -Math.PI / 2;
    bioSign.userData.noMerge = true;
    staticCastersGroup.add(bioSign);

    mergeTexturedChildren(bioGroup, { castShadow: true, receiveShadow: true });
    mergeStaticChildren(bioGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(bioGroup);
  }

  // ============================================================================
  // 13. Distant Red Desert Mesas (FAR outside: |x| >= 225, z >= 198, or z in [-265..-235]!)
  //     ZERO fence or road clipping!
  // ============================================================================
  {
    const mesaGroup = new THREE.Group();
    const mesaColors = [0xb35d3b, 0xa24e30, 0xc26e48, 0x91452b];
    const mesaTopMat = flatMat(0xd18a5c, 0.92, 0.02);

    const mesas: ReadonlyArray<[number, number, number, number, number, number]> = [
      // West horizon mesas (x <= -225)
      [-248, -170, 56, 44, 42, 0],
      [-255, -80, 64, 52, 38, 1],
      [-244, 25, 52, 48, 34, 2],
      [-258, 125, 62, 54, 40, 3],
      [-232, 205, 54, 42, 32, 0],
      // East horizon mesas (x >= +225)
      [250, -165, 58, 46, 44, 1],
      [256, -70, 64, 50, 36, 2],
      [246, 35, 54, 48, 38, 0],
      [258, 130, 60, 54, 42, 3],
      [234, 208, 56, 44, 34, 1],
      // South horizon mesas (z >= 198)
      [-150, 224, 62, 42, 36, 2],
      [-55, 232, 58, 40, 30, 0],
      [55, 230, 64, 42, 34, 1],
      [152, 222, 60, 44, 38, 3],
      // North horizon mesas cleanly behind Base North fence (-184) and well South of Planet Xenon-9 (-476): z in [-265..-235]
      [-175, -248, 62, 38, 40, 0],
      [-85, -252, 66, 36, 44, 1],
      [0, -255, 70, 34, 48, 2],
      [90, -250, 64, 38, 42, 3],
      [178, -246, 62, 38, 38, 0],
    ];

    mesas.forEach(([mx, mz, w, d, h, cIdx]) => {
      const mMat = flatMat(mesaColors[cIdx % mesaColors.length], 0.94, 0.02);
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(Math.min(w, d) * 0.42, Math.max(w, d) * 0.62, h, 7),
        mMat
      );
      base.position.set(mx, h / 2 - 0.5, mz);
      base.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
      mesaGroup.add(base);

      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(Math.min(w, d) * 0.36, Math.min(w, d) * 0.42, h * 0.16, 7),
        mesaTopMat
      );
      cap.position.set(mx, h + h * 0.04 - 0.5, mz);
      cap.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
      mesaGroup.add(cap);
    });

    mergeStaticChildren(mesaGroup, { castShadow: false, receiveShadow: true, freezeMatrix: true });
    staticCastersGroup.add(mesaGroup);
  }

  // ============================================================================
  // 14. Street Lamps, Saguaro Cacti & Desert Boulders — STRICTLY ROAD/PAD CLEARANCE GATED!
  // ============================================================================
  {
    const tryAddLamp = (x: number, z: number, yaw: number): void => {
      if (isTooCloseToAnyRoadOrPad(x, z, 0.6)) return;
      // Keep well clear of fence line z = 0
      if (Math.abs(z) < 4.0) return;
      destructibleSpawns.push({ kind: 'lamp', x, z, yaw });
      reserveCenter(x, z, 2.4, 2.4);
    };

    // Neat street lamps along Outer Town avenues (strictly outside 12m road + kerb!)
    const townLampCandidates: ReadonlyArray<[number, number, number]> = [
      // Along Main Spine x = 0 (at x = ±8.5, clear of driveways & intersections)
      [-8.5, 36, Math.PI / 2],
      [8.5, 36, -Math.PI / 2],
      [-8.5, 58, Math.PI / 2],
      [8.5, 58, -Math.PI / 2],
      [-8.5, 82, Math.PI / 2],
      [8.5, 82, -Math.PI / 2],
      [-8.5, 104, Math.PI / 2],
      [8.5, 104, -Math.PI / 2],
      // Along Outer Frontage Rd (z = 26 -> lamps at z = 18.0 & 34.0)
      [-54, 18.2, 0],
      [-26, 18.2, 0],
      [26, 18.2, 0],
      [54, 18.2, 0],
      // Along South Civic Blvd (z = 114 -> lamps at z = 122.2)
      [-68, 122.2, Math.PI],
      [-14, 122.2, Math.PI],
      [78, 122.2, Math.PI],
      // Along Base concourses (clean military flood-lamps off road edges!)
      [-18, -34.5, 0],
      [18, -34.5, 0],
      [-18, -83.5, Math.PI],
      [18, -83.5, Math.PI],
      [-18, -100.5, 0],
      [18, -100.5, 0],
      [-18, -153.5, Math.PI],
      [18, -153.5, Math.PI],
    ];
    for (const [lx, lz, lyaw] of townLampCandidates) {
      tryAddLamp(lx, lz, lyaw);
    }

    // Saguaro Cacti & Desert Boulders around Outer Town fringes (ZERO on roads, lots, or inside base!)
    const rand = mulberry32(51777);
    const rockGroup = new THREE.Group();
    const rockMatA = flatMat(0xa56242, 0.92, 0.04);
    const rockMatB = flatMat(0x8c5238, 0.92, 0.04);

    let cactusCount = 0;
    for (let attempt = 0; attempt < 220 && cactusCount < 38; attempt++) {
      const x = (rand() - 0.5) * 330;
      const z = 10 + rand() * 165; // Strictly in Outer Desert Town (+Z), never inside fenced Base!
      if (Math.abs(x) < 115 && z > 20 && z < 150) {
        // Keep inner blocks tidy; allow occasional desert cactus in wide courtyards with generous clearance
        if (isTooCloseToAnyRoadOrPad(x, z, 4.5)) continue;
      } else {
        if (isTooCloseToAnyRoadOrPad(x, z, 3.2)) continue;
      }
      destructibleSpawns.push({
        kind: 'tree',
        treeVariant: 'cactus',
        x,
        z,
        yaw: rand() * Math.PI * 2,
      });
      reserveCenter(x, z, 3.5, 3.5);
      cactusCount++;
    }

    let rockCount = 0;
    for (let attempt = 0; attempt < 180 && rockCount < 32; attempt++) {
      const x = (rand() - 0.5) * 340;
      const z = 12 + rand() * 165;
      if (Math.abs(x) < 118 && z < 154) continue; // Keep desert rocks outside the town grid!
      if (isTooCloseToAnyRoadOrPad(x, z, 4.0)) continue;

      const rScale = 1.0 + rand() * 2.2;
      const rock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(rScale, 0),
        rockCount % 2 === 0 ? rockMatA : rockMatB
      );
      rock.position.set(x, rScale * 0.42, z);
      rock.scale.set(1.25, 0.65, 1.05);
      rock.rotation.y = rand() * Math.PI;
      rockGroup.add(rock);
      reserveCenter(x, z, rScale * 2.8, rScale * 2.8);
      rockCount++;
    }
    mergeStaticChildren(rockGroup, { castShadow: true, receiveShadow: true, freezeMatrix: true });
    staticCastersGroup.add(rockGroup);
  }

  // ============================================================================
  // 15. ALIEN PLANET MINI-NEIGHBOURHOOD — "PLANET XENON-9" (center: (0, 0, -560), halfExtent: 84)
  // ============================================================================
  const alienPlanetBinSpawns: Array<{ x: number; z: number; yaw: number }> = [
    { x: -53, z: -540, yaw: Math.PI / 2 },
    { x: 53, z: -540, yaw: -Math.PI / 2 },
    { x: -53, z: -582, yaw: Math.PI / 2 },
    { x: 53, z: -582, yaw: -Math.PI / 2 },
  ];

  const alienPlanetAlienSpawns: Array<{ x: number; z: number }> = [
    { x: -16, z: -546 },
    { x: 16, z: -546 },
    { x: -16, z: -574 },
    { x: 16, z: -574 },
    { x: -54, z: -560 },
    { x: 54, z: -560 },
    { x: -24, z: -612 },
    { x: 24, z: -612 },
  ];

  {
    const cx = ALIEN_PLANET_CENTER_X;
    const cz = ALIEN_PLANET_CENTER_Z;
    const half = ALIEN_PLANET_HALF_EXTENT;

    // 15A. Alien Regolith Ground Sheet (190 x 190 centered at (0, 0.01, -560))
    const alienRegTex = getAlienRegolithTexture(14, 14);
    const alienGround = new THREE.Mesh(
      new THREE.PlaneGeometry(190, 190),
      new THREE.MeshStandardMaterial({
        color: alienRegTex ? 0xffffff : 0x241c3d,
        map: alienRegTex ?? undefined,
        roughness: 0.9,
        metalness: 0.08,
        flatShading: true,
      })
    );
    alienGround.rotation.x = -Math.PI / 2;
    alienGround.position.set(cx, 0.01, cz);
    alienGround.receiveShadow = true;
    alienGround.userData.noMerge = true;
    alienPlanetGroup.add(alienGround);

    // 15B. Alien Obsidian Glowing Roads (Arrival Blvd + Alien Ring Loop + Central Plaza)
    const obsidianRoadMat = flatMat(0x161229, 0.62, 0.34);
    const cyanEdgeMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff });
    const magentaEdgeMat = new THREE.MeshBasicMaterial({ color: 0xe879f9 });

    const addAlienRoad = (rx1: number, rz1: number, rx2: number, rz2: number, width: number): void => {
      const dx = rx2 - rx1;
      const dz = rz2 - rz1;
      const len = Math.hypot(dx, dz);
      const isNS = Math.abs(dz) >= Math.abs(dx);
      const mx = (rx1 + rx2) / 2;
      const mz = (rz1 + rz2) / 2;
      const totalLen = len + width;
      const halfW = width / 2;

      if (isNS) {
        reserveRect(mx - halfW - 1.2, mx + halfW + 1.2, Math.min(rz1, rz2) - halfW, Math.max(rz1, rz2) + halfW);
      } else {
        reserveRect(Math.min(rx1, rx2) - halfW, Math.max(rx1, rx2) + halfW, mz - halfW - 1.2, mz + halfW + 1.2);
      }

      const slab = new THREE.Mesh(
        new THREE.PlaneGeometry(isNS ? width : totalLen, isNS ? totalLen : width),
        obsidianRoadMat
      );
      slab.rotation.x = -Math.PI / 2;
      slab.position.set(mx, isNS ? 0.022 : 0.02, mz);
      slab.receiveShadow = true;
      slab.userData.noMerge = true;
      alienPlanetGroup.add(slab);

      // Glowing bioluminescent cyan edge strips
      for (const side of [-1, 1] as const) {
        const strip = new THREE.Mesh(
          new THREE.PlaneGeometry(isNS ? 0.28 : len - 4, isNS ? len - 4 : 0.28),
          cyanEdgeMat
        );
        strip.rotation.x = -Math.PI / 2;
        strip.position.set(
          mx + (isNS ? side * (halfW - 0.45) : 0),
          0.026,
          mz + (isNS ? 0 : side * (halfW - 0.45))
        );
        strip.userData.noMerge = true;
        alienPlanetGroup.add(strip);
      }
    };

    // Arrival Boulevard: x = 0, z = -492..-560 (width 14m, unobstructed straight North from Stargate B!)
    addAlienRoad(0, -492, 0, -560, 14);
    // Wide smooth Alien Ring Loop around (0, -560)
    addAlienRoad(-46, -516, -46, -604, 12);
    addAlienRoad(46, -516, 46, -604, 12);
    addAlienRoad(-46, -516, 46, -516, 12);
    addAlienRoad(-46, -604, 46, -604, 12);

    // Glowing Central Alien Plaza Disc around Central Spire at (0, -560)
    const plazaDisc = new THREE.Mesh(
      new THREE.CircleGeometry(15.5, 24),
      obsidianRoadMat
    );
    plazaDisc.rotation.x = -Math.PI / 2;
    plazaDisc.position.set(0, 0.024, -560);
    plazaDisc.receiveShadow = true;
    plazaDisc.userData.noMerge = true;
    alienPlanetGroup.add(plazaDisc);

    const plazaRing = new THREE.Mesh(
      new THREE.RingGeometry(14.5, 15.2, 32),
      magentaEdgeMat
    );
    plazaRing.rotation.x = -Math.PI / 2;
    plazaRing.position.set(0, 0.028, -560);
    plazaRing.userData.noMerge = true;
    alienPlanetGroup.add(plazaRing);
    reserveCenter(0, -560, 34, 34);

    // Reserve Stargate B arrival area (0, -492) + clear south margin
    reserveCenter(0, -492, 22, 22);

    // 15C. Perimeter Glowing Basalt & Crystal Canyon Walls (±84m with SOLID boundary colliders!)
    const canyonGroup = new THREE.Group();
    const basaltMat = flatMat(0x2a2146, 0.86, 0.14);
    const basaltDarkMat = flatMat(0x1b1433, 0.9, 0.12);
    const crystalCyanMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const crystalMagMat = new THREE.MeshBasicMaterial({ color: 0xd946ef });

    // 4 solid perimeter physics walls so players/vehicles can NEVER drive off Planet Xenon-9!
    addStaticBoxCollider(world, groundMaterial, cx, 7.0, cz - half - 1.5, half * 2 + 8, 14.0, 3.0); // North z=-644
    addStaticBoxCollider(world, groundMaterial, cx, 7.0, cz + half + 1.5, half * 2 + 8, 14.0, 3.0); // South z=-476
    addStaticBoxCollider(world, groundMaterial, cx - half - 1.5, 7.0, cz, 3.0, 14.0, half * 2 + 8); // West x=-84
    addStaticBoxCollider(world, groundMaterial, cx + half + 1.5, 7.0, cz, 3.0, 14.0, half * 2 + 8); // East x=+84

    const alienRand = mulberry32(90091);
    const buildCanyonWallSegment = (wx: number, wz: number, idx: number): void => {
      const h = 11 + alienRand() * 14;
      const rTop = 5 + alienRand() * 4;
      const rBot = rTop + 3.5;
      const crag = new THREE.Mesh(
        new THREE.CylinderGeometry(rTop, rBot, h, 6),
        idx % 2 === 0 ? basaltMat : basaltDarkMat
      );
      crag.position.set(wx, h / 2 - 0.5, wz);
      crag.rotation.y = alienRand() * Math.PI;
      canyonGroup.add(crag);

      // Periodic glowing alien crystal shard jutting out of canyon cliff
      if (idx % 3 === 0) {
        const shard = new THREE.Mesh(
          new THREE.ConeGeometry(1.1 + alienRand() * 0.8, 5.5 + alienRand() * 4.0, 5),
          idx % 6 === 0 ? crystalCyanMat : crystalMagMat
        );
        shard.position.set(wx, h * 0.45, wz);
        shard.rotation.z = (alienRand() - 0.5) * 0.7;
        shard.rotation.x = (alienRand() - 0.5) * 0.7;
        shard.userData.noMerge = true;
        alienPlanetGroup.add(shard);
      }
    };

    let cIdx = 0;
    for (let x = -half - 2; x <= half + 2; x += 14) {
      buildCanyonWallSegment(x, cz - half - 5, cIdx++);
      buildCanyonWallSegment(x, cz + half + 5, cIdx++);
    }
    for (let z = cz - half + 10; z <= cz + half - 10; z += 14) {
      buildCanyonWallSegment(cx - half - 5, z, cIdx++);
      buildCanyonWallSegment(cx + half + 5, z, cIdx++);
    }
    mergeStaticChildren(canyonGroup, { castShadow: false, receiveShadow: true, freezeMatrix: true });
    alienPlanetGroup.add(canyonGroup);

    // 15D. Alien Architecture — 6 Alien Dome Pods + Central Alien Spire Monument + Arrival Obelisks
    const alienArchGroup = new THREE.Group();
    const domeMetalMat = flatMat(0x4c3f7a, 0.36, 0.62);
    const domeBaseMat = flatMat(0x282042, 0.5, 0.5);
    const tealGlowMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });

    const domeCoords: ReadonlyArray<[number, number]> = [
      [-66, -536],
      [-66, -584],
      [66, -536],
      [66, -584],
      [-24, -624],
      [24, -624],
    ];

    domeCoords.forEach(([dx, dz], idx) => {
      reserveCenter(dx, dz, 16, 16);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 6.6, 2.0, 10), domeBaseMat);
      base.position.set(dx, 1.0, dz);
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(5.4, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
        domeMetalMat
      );
      dome.position.set(dx, 1.8, dz);
      const spire = new THREE.Mesh(new THREE.ConeGeometry(0.65, 3.8, 6), domeBaseMat);
      spire.position.set(dx, 8.6, dz);
      alienArchGroup.add(base, dome, spire);

      // Glowing teal viewport ring & hovering energy halo
      const viewportBand = new THREE.Mesh(
        new THREE.TorusGeometry(5.45, 0.24, 6, 20),
        idx % 2 === 0 ? tealGlowMat : crystalMagMat
      );
      viewportBand.rotation.x = Math.PI / 2;
      viewportBand.position.set(dx, 2.75, dz);
      viewportBand.userData.noMerge = true;
      alienPlanetGroup.add(viewportBand);

      const hoverRing = new THREE.Mesh(
        new THREE.TorusGeometry(2.6, 0.14, 6, 18),
        idx % 2 === 0 ? crystalCyanMat : crystalMagMat
      );
      hoverRing.rotation.x = Math.PI / 2;
      hoverRing.position.set(dx, 9.2, dz);
      hoverRing.userData.noMerge = true;
      alienPlanetGroup.add(hoverRing);

      addStaticBoxCollider(world, groundMaterial, dx, 3.8, dz, 11.4, 7.6, 11.4);
    });

    // Glowing Central Alien Spire Monument at (0, -560)
    {
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.6, 1.6, 8), domeBaseMat);
      plinth.position.set(0, 0.8, -560);
      const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.6, 16.5, 6), domeMetalMat);
      obelisk.position.set(0, 9.8, -560);
      const tip = new THREE.Mesh(new THREE.OctahedronGeometry(2.2, 0), crystalCyanMat);
      tip.position.set(0, 20.0, -560);
      tip.userData.noMerge = true;
      alienPlanetGroup.add(tip);

      for (const ry of [6.5, 11.5, 16.0]) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(3.6 - (ry - 6.5) * 0.12, 0.18, 6, 22),
          ry === 11.5 ? crystalMagMat : crystalCyanMat
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.set(0, ry, -560);
        ring.userData.noMerge = true;
        alienPlanetGroup.add(ring);
      }

      alienArchGroup.add(plinth, obelisk);
      addStaticBoxCollider(world, groundMaterial, 0, 5.0, -560, 8.8, 10.0, 8.8);
    }

    // Twin Crystalline Arrival Obelisks flanking the arrival boulevard vista at (-22, -496) and (+22, -496)
    for (const ox of [-22, 22]) {
      reserveCenter(ox, -496, 8, 8);
      const base = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.4, 3.2), domeBaseMat);
      base.position.set(ox, 0.7, -496);
      const crystal = new THREE.Mesh(new THREE.ConeGeometry(1.6, 10.5, 5), domeMetalMat);
      crystal.position.set(ox, 6.6, -496);
      const glowTip = new THREE.Mesh(new THREE.OctahedronGeometry(1.05, 0), crystalMagMat);
      glowTip.position.set(ox, 12.6, -496);
      glowTip.userData.noMerge = true;
      alienPlanetGroup.add(glowTip);
      alienArchGroup.add(base, crystal);
      addStaticBoxCollider(world, groundMaterial, ox, 4.0, -496, 3.4, 8.0, 3.4);
    }

    // Planet Xenon-9 Welcome Monolith Sign cleanly off the East edge of the arrival boulevard at (13, -504)
    const xenonSignTex = getSignTexture(
      'xenon9_sign',
      'PLANET XENON-9',
      'GALACTIC SANITATION SECTOR • STARGATE LINK',
      '#140d29',
      '#00f5ff',
      '#00f5ff',
      '#e879f9'
    );
    const xenonSign = new THREE.Mesh(
      new THREE.BoxGeometry(9.2, 2.2, 0.35),
      new THREE.MeshBasicMaterial({ map: xenonSignTex ?? undefined, color: xenonSignTex ? 0xffffff : 0x00f5ff })
    );
    xenonSign.position.set(14.5, 3.2, -504);
    xenonSign.rotation.y = -Math.PI * 0.18;
    xenonSign.userData.noMerge = true;
    alienPlanetGroup.add(xenonSign);
    const xenonPost = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 2.6, 6), domeBaseMat);
    xenonPost.position.set(14.5, 1.3, -504);
    alienArchGroup.add(xenonPost);
    reserveCenter(14.5, -504, 7, 5);

    mergeStaticChildren(alienArchGroup, { castShadow: true, receiveShadow: true });
    alienPlanetGroup.add(alienArchGroup);

    // 15E. Bioluminescent Alien Mushroom Trees & Crystal Clusters (strictly off every alien road!)
    const floraGroup = new THREE.Group();
    const stalkMat = flatMat(0x52447a, 0.72, 0.12);
    const capColors = [0x06b6d4, 0xd946ef, 0x22c55e, 0x8b5cf6];

    // Reserve alien bin spawns so flora never blocks wheelie bins!
    for (const b of alienPlanetBinSpawns) {
      reserveCenter(b.x, b.z, 5.0, 5.0);
    }

    let floraCount = 0;
    for (let attempt = 0; attempt < 220 && floraCount < 36; attempt++) {
      const fx = cx + (alienRand() - 0.5) * (half * 2 - 14);
      const fz = cz + (alienRand() - 0.5) * (half * 2 - 14);
      if (isTooCloseToAnyRoadOrPad(fx, fz, 2.8)) continue;

      if (floraCount % 3 !== 0) {
        // Bioluminescent Alien Mushroom Tree
        const h = 2.6 + alienRand() * 2.8;
        const capR = 1.4 + alienRand() * 1.4;
        const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.45, h, 7), stalkMat);
        stalk.position.set(fx, h / 2, fz);
        floraGroup.add(stalk);

        const capColor = capColors[floraCount % capColors.length];
        const cap = new THREE.Mesh(
          new THREE.SphereGeometry(capR, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
          new THREE.MeshBasicMaterial({ color: capColor })
        );
        cap.position.set(fx, h - 0.15, fz);
        cap.userData.noMerge = true;
        alienPlanetGroup.add(cap);
      } else {
        // Glowing Alien Crystal Cluster
        const cMat = floraCount % 2 === 0 ? crystalCyanMat : crystalMagMat;
        for (let s = 0; s < 3; s++) {
          const sh = 1.6 + alienRand() * 2.4;
          const shard = new THREE.Mesh(new THREE.ConeGeometry(0.35 + alienRand() * 0.28, sh, 5), cMat);
          shard.position.set(fx + (s - 1) * 0.45, sh * 0.48, fz + (alienRand() - 0.5) * 0.5);
          shard.rotation.z = (s - 1) * 0.24;
          shard.userData.noMerge = true;
          alienPlanetGroup.add(shard);
        }
      }
      reserveCenter(fx, fz, 4.2, 4.2);
      floraCount++;
    }

    mergeStaticChildren(floraGroup, { castShadow: false, receiveShadow: true, freezeMatrix: true });
    alienPlanetGroup.add(floraGroup);
  }

  // ============================================================================
  // 16. Optimize & Add Static Scene Groups
  // ============================================================================
  mergeStaticChildren(staticGroundGroup, {
    castShadow: false,
    receiveShadow: true,
    skip: (o) => Boolean(o.userData?.noMerge),
    freezeMatrix: true,
  });
  mergeStaticChildren(staticCastersGroup, {
    castShadow: true,
    receiveShadow: true,
    skip: (o) => Boolean(o.userData?.noMerge),
    freezeMatrix: true,
  });

  scene.add(staticGroundGroup);
  scene.add(staticCastersGroup);
  scene.add(alienPlanetGroup);

  // ============================================================================
  // 17. Assemble Exact Area51Info & SuburbLayout Return Object
  // ============================================================================
  const laserGates: Area51LaserGateSpawn[] = [
    { id: 'gate_central_s', x: 0, z: -40, spanAxis: 'x', spanWidth: 12.6, phaseOffset: 0.0, cyclePeriod: 8.5 },
    { id: 'gate_west', x: -86, z: -60, spanAxis: 'x', spanWidth: 12.6, phaseOffset: 2.2, cyclePeriod: 8.5 },
    { id: 'gate_east', x: 86, z: -60, spanAxis: 'x', spanWidth: 12.6, phaseOffset: 4.4, cyclePeriod: 8.5 },
    { id: 'gate_central_n', x: 0, z: -126, spanAxis: 'x', spanWidth: 12.6, phaseOffset: 6.1, cyclePeriod: 8.5 },
  ];

  // 4 Dedicated Radioactive Facility Bins inside the Fenced Base
  const facilityBinSpawns: Array<{ x: number; z: number; yaw: number }> = [
    { x: -24, z: -20, yaw: 0 },
    { x: 20, z: -32, yaw: Math.PI },
    { x: -79, z: -98, yaw: Math.PI / 2 },
    { x: 79, z: -98, yaw: -Math.PI / 2 },
  ];

  // 12 Radioactive Barrels placed cleanly in neat clusters beside hangars, containment pad, and disposal pit
  const barrelSpawns: Array<{ x: number; z: number }> = [
    // Hangar 18 West flank cluster
    { x: -63, z: -50 },
    { x: -63, z: -52.5 },
    { x: -65, z: -51.2 },
    // Hangar 23 West flank cluster
    { x: -63, z: -120 },
    { x: -63, z: -122.5 },
    { x: -65, z: -121.2 },
    // Bio-Lab Containment Pad North-East cluster
    { x: 122, z: -118 },
    { x: 124.2, z: -118 },
    { x: 123.1, z: -116.2 },
    // Classified Disposal Pit cluster (inside dump bay apron, off driving center)
    { x: 48.5, z: 128 },
    { x: 48.5, z: 130.4 },
    { x: 67.5, z: 129.2 },
  ];

  const stargateA = new THREE.Vector3(46, 0, -64);
  const stargateB = new THREE.Vector3(0, 0, -492);

  const alienPlanet: Area51AlienPlanetInfo = {
    centerX: ALIEN_PLANET_CENTER_X,
    centerZ: ALIEN_PLANET_CENTER_Z,
    halfExtent: ALIEN_PLANET_HALF_EXTENT,
    stargatePos: stargateB.clone(),
    stargateYaw: Math.PI,
    binSpawns: alienPlanetBinSpawns,
    alienSpawns: alienPlanetAlienSpawns,
  };

  const area51: Area51Info = {
    enabled: true,
    hangars,
    laserGates,
    barrelSpawns,
    miniUfoSpawns: [], // Single UFO model only!
    securityFenceZ: 0,
    secureZoneBounds: { minX: -148, maxX: 148, minZ: -184, maxZ: 0 },
    checkpointPos: new THREE.Vector3(0, 0, 0),
    stargateA,
    stargateB,
    stargateAYaw: 0,
    stargateBYaw: Math.PI,
    energyBeamPos: new THREE.Vector3(-46, 0, -116),
    energyBeamTargetPos: new THREE.Vector3(-46, 0, -141),
    antiGravPadPos: new THREE.Vector3(0, 0, -58),
    blackHoleGenPos: new THREE.Vector3(46, 0, -128),
    flyableUfoSpawn: new THREE.Vector3(-46, 0, -58),
    smuggleDropZone,
    securityDropZone,
    facilityBinSpawns,
    alienPlanet,
  };

  const unusedSchoolZone: TipZoneInfo = { center: new THREE.Vector3(0, 0, 9999), radius: 1 };
  const unusedHospitalZone: TipZoneInfo = { center: new THREE.Vector3(0, 0, 9999), radius: 1 };
  const unusedPondZone: PondZoneInfo = {
    center: new THREE.Vector3(0, 0, 9999),
    radiusX: 1,
    radiusZ: 1,
    waterLevel: 0,
  };

  const getHouseLawnAt = (x: number, z: number): number => {
    for (let i = 0; i < houses.length; i++) {
      const h = houses[i];
      const dx = x - h.lawnCenter.x;
      const dz = z - h.lawnCenter.z;
      if (dx * dx + dz * dz <= h.lawnRadius * h.lawnRadius) {
        return i;
      }
    }
    return -1;
  };

  const isInTipZone = (x: number, z: number): boolean => {
    const dx = x - tipZone.center.x;
    const dz = z - tipZone.center.z;
    return dx * dx + dz * dz <= tipZone.radius * tipZone.radius;
  };

  const isInServoZone = (x: number, z: number): boolean => {
    const dx = x - servoZone.center.x;
    const dz = z - servoZone.center.z;
    return dx * dx + dz * dz <= servoZone.radius * servoZone.radius;
  };

  return {
    neighborhoodId: 'area51',
    neighborhoodName: 'Sector 51 Secret Base',
    hasSchool: false,
    hasHospital: false,
    houses,
    tipZone,
    depotZone,
    schoolZone: unusedSchoolZone,
    hospitalZone: unusedHospitalZone,
    servoZone,
    pondZone: unusedPondZone,
    policeStation,
    area51,
    launchPadZone,
    containmentZone,
    truckSpawnPos: new THREE.Vector3(18, 0.05, 121.5),
    truckSpawnYaw: 0,
    worldHalfExtent: EARTH_WORLD_HALF_EXTENT,
    roadNodes,
    roadSegments,
    destructibleSpawns,
    parkedCarSpawns,
    doorways,
    getHouseLawnAt,
    isInTipZone,
    isInSchoolZone: () => false,
    isInHospitalZone: () => false,
    isInServoZone,
    isInPond: () => false,
    getWaterDepthAt: () => ({
      inWater: false,
      depth: 0,
      surfaceY: 0,
      floorY: 0,
      isOcean: false,
    }),
    isInSandTrap: () => false,
    getTerrainHeightAt: () => 0,
    isOnIce: () => false,
    isInSnowbank: () => false,
  };
}
