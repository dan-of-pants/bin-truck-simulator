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
  OutfitChangeRoomInfo,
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
const ALIEN_PLANET_CENTER_Z = -1800;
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
  const earthWorldGroup = new THREE.Group();
  earthWorldGroup.name = 'EarthWorldGroup';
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
  desertGround.position.set(0, -0.04, -10); // z spans -340..+320
  desertGround.receiveShadow = true;
  desertGround.userData.noMerge = true;
  staticGroundGroup.add(desertGround);

  // Clean concrete tarmac apron across the Fenced Classified Facility floor (x: -124..+124, z: -152..0)
  const baseSlabTex = getFootpathTexture(22, 14);
  const baseConcreteApron = new THREE.Mesh(
    new THREE.PlaneGeometry(248, 152),
    new THREE.MeshStandardMaterial({
      color: 0xa69d8a,
      map: baseSlabTex ?? undefined,
      roughness: 0.94,
      metalness: 0.02,
      flatShading: true,
    })
  );
  baseConcreteApron.rotation.x = -Math.PI / 2;
  baseConcreteApron.position.set(0, -0.015, -76);
  baseConcreteApron.receiveShadow = true;
  baseConcreteApron.userData.noMerge = true;
  staticGroundGroup.add(baseConcreteApron);

  // ============================================================================
  // 3. Earth Road Network (12m wide everywhere, clean tarmac + runway dashes + kerbs)
  //    Strict Y layering to eliminate ALL Z-fighting:
  //      desertGround (-0.04) < baseConcreteApron (-0.015) < concrete aprons (+0.008)
  //      < N-S asphalt (+0.020) < N-S markings (+0.028)
  //      < E-W asphalt (+0.032) < E-W markings (+0.040)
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
    opts?: {
      width?: number;
      recordSegment?: boolean;
      withDashes?: boolean;
      padMin?: boolean;
      padMax?: boolean;
      crossings?: readonly number[];
    }
  ): void => {
    const width = opts?.width ?? ROAD_WIDTH;
    const recordSegment = opts?.recordSegment ?? true;
    const withDashes = opts?.withDashes ?? true;
    const padMin = opts?.padMin ?? true;
    const padMax = opts?.padMax ?? true;
    const crossings = opts?.crossings ?? [];

    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.1) return;
    const isNS = Math.abs(dz) >= Math.abs(dx);
    const halfW = width / 2;

    if (recordSegment) {
      roadSegments.push({ x1, z1, x2, z2, width });
    }

    const minAxis = isNS ? Math.min(z1, z2) : Math.min(x1, x2);
    const maxAxis = isNS ? Math.max(z1, z2) : Math.max(x1, x2);
    const spanMin = minAxis - (padMin ? halfW : 0);
    const spanMax = maxAxis + (padMax ? halfW : 0);
    const totalLen = spanMax - spanMin;
    const midAxis = (spanMin + spanMax) / 2;
    const cx = isNS ? (x1 + x2) / 2 : midAxis;
    const cz = isNS ? midAxis : (z1 + z2) / 2;

    // Reserve road footprint + 0.8m kerb shoulder
    if (isNS) {
      reserveRect(cx - halfW - 0.8, cx + halfW + 0.8, spanMin, spanMax);
    } else {
      reserveRect(spanMin, spanMax, cz - halfW - 0.8, cz + halfW + 0.8);
    }

    // E-W asphalt sits +0.012m above N-S asphalt so intersection crossings never Z-fight
    const roadY = isNS ? 0.02 : 0.032;
    const markingY = roadY + 0.008;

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
    slab.position.set(cx, roadY, cz);
    slab.receiveShadow = true;
    slab.userData.noMerge = true;
    staticGroundGroup.add(slab);

    // Split road line intervals around perpendicular intersection crossings so lines never cross or flicker
    const sortedCrossings = [...crossings].sort((a, b) => a - b);
    const buildClearIntervals = (start: number, end: number, clearHalf: number): Array<[number, number]> => {
      const intervals: Array<[number, number]> = [];
      let cursor = start;
      for (let i = 0; i < sortedCrossings.length; i++) {
        const c = sortedCrossings[i];
        const gapStart = c - clearHalf;
        const gapEnd = c + clearHalf;
        if (gapStart > cursor + 0.8) {
          intervals.push([cursor, Math.min(gapStart, end)]);
        }
        cursor = Math.max(cursor, gapEnd);
        if (cursor >= end) break;
      }
      if (end > cursor + 0.8) {
        intervals.push([cursor, end]);
      }
      return intervals;
    };

    const edgeIntervals = buildClearIntervals(minAxis + 1.0, maxAxis - 1.0, halfW + 0.8);
    if (isNS) {
      for (const [s0, s1] of edgeIntervals) {
        const segLen = s1 - s0;
        const segMid = (s0 + s1) / 2;
        for (const side of [-1, 1] as const) {
          const line = new THREE.Mesh(new THREE.PlaneGeometry(0.18, segLen), edgeLineMat);
          line.rotation.x = -Math.PI / 2;
          line.position.set(cx + side * (halfW - 0.55), markingY, segMid);
          staticGroundGroup.add(line);
        }
      }
      if (withDashes) {
        const startZ = minAxis + 8;
        const endZ = maxAxis - 8;
        for (let z = startZ; z <= endZ; z += 7.5) {
          let inIntersection = false;
          for (let i = 0; i < sortedCrossings.length; i++) {
            if (Math.abs(z - sortedCrossings[i]) < halfW + 2.6) {
              inIntersection = true;
              break;
            }
          }
          if (inIntersection) continue;
          const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 3.4), dashMat);
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(cx, markingY, z);
          staticGroundGroup.add(dash);
        }
      }
    } else {
      for (const [s0, s1] of edgeIntervals) {
        const segLen = s1 - s0;
        const segMid = (s0 + s1) / 2;
        for (const side of [-1, 1] as const) {
          const line = new THREE.Mesh(new THREE.PlaneGeometry(segLen, 0.18), edgeLineMat);
          line.rotation.x = -Math.PI / 2;
          line.position.set(segMid, markingY, cz + side * (halfW - 0.55));
          staticGroundGroup.add(line);
        }
      }
      if (withDashes) {
        const startX = minAxis + 8;
        const endX = maxAxis - 8;
        for (let x = startX; x <= endX; x += 7.5) {
          let inIntersection = false;
          for (let i = 0; i < sortedCrossings.length; i++) {
            if (Math.abs(x - sortedCrossings[i]) < halfW + 2.6) {
              inIntersection = true;
              break;
            }
          }
          if (inIntersection) continue;
          const dash = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.24), dashMat);
          dash.rotation.x = -Math.PI / 2;
          dash.position.set(x, markingY, cz);
          staticGroundGroup.add(dash);
        }
      }
    }
  };

  // --- A. Outer Desert Military Town Roads (UNFENCED!) ---
  addRoadStrip(0, 0, 0, 114, { padMin: false, padMax: true, crossings: [26, 70, 114] }); // Main N-S Spine (Outer Town half, butts cleanly at z=0)
  addRoadStrip(-80, 26, -80, 114, { crossings: [26, 70, 114] }); // West Town Ave
  addRoadStrip(80, 26, 80, 114, { crossings: [26, 70, 114] }); // East Town Ave
  addRoadStrip(-80, 26, 80, 26, { crossings: [-80, 0, 80] }); // Outer Frontage Rd (Conspiracy Nutters along north verge z=+18)
  addRoadStrip(-80, 70, 80, 70, { crossings: [-80, 0, 80] }); // Mid Town Ave
  addRoadStrip(-80, 114, 80, 114, { crossings: [-80, 0, 80] }); // South Civic Blvd

  // --- B. Classified Secure Facility Roads (FENCED! Tighter, denser military base layout!) ---
  addRoadStrip(0, 0, 0, -132, { padMin: true, padMax: false, crossings: [-22, -78, -132] }); // Central Runway Blvd (butts cleanly at z=0)
  addRoadStrip(-72, -22, -72, -132, { crossings: [-22, -78, -132] }); // West Hangar Taxiway
  addRoadStrip(72, -22, 72, -132, { crossings: [-22, -78, -132] }); // East Hangar Taxiway
  addRoadStrip(-104, -22, 104, -22, { crossings: [-72, 0, 72] }); // South Security Concourse
  addRoadStrip(-104, -78, 104, -78, { crossings: [-72, 0, 72] }); // Mid Research Concourse
  addRoadStrip(-104, -132, 104, -132, { crossings: [-72, 0, 72] }); // North Experimental Concourse

  // --- C. Clean Paved Spurs & Driveways to Hangars / Pads (strictly trimmed clear of road asphalt & below roadY!) ---
  const addPavedApron = (cx: number, cz: number, w: number, d: number, color = 0x5c6169, y = 0.008): void => {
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

  // Hangar 18 through-runway apron (strictly between South Security Concourse z=-28 and Mid Research Concourse z=-72)
  addPavedApron(-36, -50, 16, 44, 0x5a6068, 0.008);
  // Hangar 51 Stargate driveway (strictly north of South Security Concourse z=-28 to back of Hangar 51 z=-65)
  addPavedApron(36, -46.5, 16, 37, 0x5a6068, 0.008);
  // Hangar 23 Helio-Vortex Lab driveway & test floor (strictly north of Mid Research Concourse z=-84 to z=-123)
  addPavedApron(-36, -103.5, 18, 39, 0x565c64, 0.008);
  // Singularity Reactor courtyard & approach (strictly north of Mid Research Concourse z=-84 to z=-121)
  addPavedApron(36, -102.5, 24, 37, 0x3b364d, 0.008);
  // Hangar 09 (Bio-Specimen Containment) floor + South forecourt (strictly north of z=-28 to z=-62) + East Taxiway spur
  addPavedApron(96, -45, 22, 34, 0x565d66, 0.008);
  addPavedApron(81.5, -33, 7, 10, 0x5a6068, 0.008);
  // Spurs to outer tarmac bays (trimmed strictly between taxiway edge ±78 and pad edges!)
  addPavedApron(-82, -50, 8, 12, 0x5a6068, 0.008); // Smuggler Drop spur (-86..-78)
  addPavedApron(-81, -106, 6, 12, 0x5a6068, 0.008); // Anti-Gravity Research Bay spur (-84..-78)
  addPavedApron(81, -106, 6, 12, 0x5a6068, 0.008); // Bio-Lab Containment spur (78..84)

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
  const nBW_S = addNode(-72, -22);
  const nBC_S = addNode(0, -22);
  const nBE_S = addNode(72, -22);
  const nBW_M = addNode(-72, -78);
  const nBC_M = addNode(0, -78);
  const nBE_M = addNode(72, -78);
  const nBW_N = addNode(-72, -132);
  const nBC_N = addNode(0, -132);
  const nBE_N = addNode(72, -132);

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

    // Concrete forecourt connecting cleanly up to Mid Town Ave north edge (z = 64)
    addPavedApron(40, 50.5, 34, 27, 0x737982, 0.008);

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
    // Concrete compound apron connecting cleanly to South Civic Blvd south edge (z = 120)
    addPavedApron(-42, 135, 34, 30, 0x777e86, 0.008);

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
    addPavedApron(18, 132.5, 30, 25, 0x6f767f, 0.008);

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
    addPavedApron(58, 133.5, 28, 27, 0x5c6168, 0.008);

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

  // --- 7E. "The Little A'Le'Inn" Desert Alien Tavern (`kind: 'bar'`, East Inner South lot at (+40, 92)) ---
  {
    // Connects cleanly North (-Z) to Mid Town Ave south edge (z = 76)
    addPavedApron(40, 87, 26, 22, 0x706a60, 0.008);
    reserveCenter(40, 94, 22, 16);

    const innGroup = new THREE.Group();
    const stuccoMat = flatMat(0xd4b28c, 0.88, 0.03, {
      map: getCommercialWallTexture(3, 1.5),
    });
    const timberMat = flatMat(0x5c3c28, 0.86, 0.05);
    const roofTinMat = flatMat(0x4a525a, 0.78, 0.2, {
      map: getRoofTexture('corrugated', 4, 2),
    });
    const warmWindowMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });
    const neonGreenMat = new THREE.MeshBasicMaterial({ color: 0x39ff14 });
    const ufoMetalMat = flatMat(0x94a3b8, 0.32, 0.72);

    // Main Desert Saloon Building (x: 31..49, z: 89..99 — 6m clear of Barracks #12 & #13!)
    const mainHall = new THREE.Mesh(new THREE.BoxGeometry(18.0, 5.2, 10.0), stuccoMat);
    mainHall.position.set(40, 2.6, 94);
    const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(18.8, 0.45, 10.8), roofTinMat);
    roofDeck.position.set(40, 5.4, 94);
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(18.4, 1.1, 0.55), timberMat);
    parapet.position.set(40, 5.85, 89.2);

    // Covered Saloon Porch facing North (-Z) at z = 86.4..89.0
    const porchDeck = new THREE.Mesh(new THREE.BoxGeometry(17.4, 0.2, 2.8), timberMat);
    porchDeck.position.set(40, 0.1, 87.6);
    const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(17.8, 0.28, 3.1), roofTinMat);
    porchRoof.position.set(40, 3.55, 87.5);
    for (const px of [31.8, 36.2, 43.8, 48.2]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.26, 3.4, 0.26), timberMat);
      post.position.set(px, 1.8, 86.35);
      innGroup.add(post);
    }

    // Swinging saloon doorway + glowing amber tavern windows on North wall (z = 88.9)
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.75, 0.26), timberMat);
    doorFrame.position.set(40, 1.45, 88.94);
    innGroup.add(mainHall, roofDeck, parapet, porchDeck, porchRoof, doorFrame);

    for (const wx of [34.5, 45.5]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.75, 0.16), warmWindowMat);
      win.position.set(wx, 2.15, 88.92);
      win.userData.noMerge = true;
      staticCastersGroup.add(win);
    }

    // Kitsch Rooftop Mini-Saucer Ornament + Neon Green Trim Strip!
    const roofSaucer = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.4, 0.65, 12), ufoMetalMat);
    roofSaucer.position.set(40, 6.9, 93.2);
    const roofDome = new THREE.Mesh(new THREE.SphereGeometry(1.05, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), neonGreenMat);
    roofDome.position.set(40, 7.15, 93.2);
    roofDome.userData.noMerge = true;
    staticCastersGroup.add(roofDome);

    const neonBar = new THREE.Mesh(new THREE.BoxGeometry(17.6, 0.18, 0.18), neonGreenMat);
    neonBar.position.set(40, 3.72, 86.0);
    neonBar.userData.noMerge = true;
    staticCastersGroup.add(neonBar);
    innGroup.add(roofSaucer);

    // Neon Green Illuminated "THE LITTLE A'LE'INN" Sign facing North (-Z)
    const innSignTex = getSignTexture(
      'little_ale_inn_sign',
      "THE LITTLE A'LE'INN",
      'DESERT ALIEN TAVERN • COLD PINTS & UFO TALES',
      '#102418',
      '#39ff14',
      '#39ff14',
      '#fde047'
    );
    const innSign = new THREE.Mesh(
      new THREE.BoxGeometry(13.8, 2.15, 0.34),
      new THREE.MeshBasicMaterial({ map: innSignTex ?? undefined, color: innSignTex ? 0xffffff : 0x39ff14 })
    );
    innSign.position.set(40, 6.15, 88.8);
    innSign.rotation.y = Math.PI;
    innSign.userData.noMerge = true;
    staticCastersGroup.add(innSign);

    addStaticBoxCollider(world, groundMaterial, 40, 2.8, 94, 18.2, 5.6, 10.2);

    mergeTexturedChildren(innGroup, { castShadow: true, receiveShadow: true });
    mergeStaticChildren(innGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(innGroup);

    registerDoorway(
      {
        id: 'area51_bar',
        kind: 'bar',
        label: "The Little A'Le'Inn",
        entryPos: new THREE.Vector3(40, 0, 86.2),
        exitYaw: Math.PI,
        seed: 51905,
      },
      0.03
    );
  }

  // --- 7F. Outfit Change Rooms disabled for v0.9.0 ---
  const changeRooms: OutfitChangeRoomInfo[] = [];

  // ============================================================================
  // 8. Classified Secure Facility Perimeter Fence & Checkpoint (x: -124..+124, z: -152..0)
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
    addFenceRun(-124, 0, -14.2, 0, 0, true);
    addFenceRun(14.2, 0, 124, 0, 0, true);
    // West wall x = -124: z = -152..0
    addFenceRun(-124, -152, -124, 0, -Math.PI / 2, true);
    // East wall x = +124: z = -152..0
    addFenceRun(124, -152, 124, 0, Math.PI / 2, true);
    // North wall z = -152: x = -124..+124
    addFenceRun(-124, -152, 124, -152, Math.PI, true);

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
  // 9. 4 Corner Radar Watchtowers (tighter base corners, far from every road & building!)
  // ============================================================================
  const cornerTowers: ReadonlyArray<[number, number, number]> = [
    [-114, -12, Math.PI * 0.25],
    [114, -12, -Math.PI * 0.25],
    [-114, -142, Math.PI * 0.75],
    [114, -142, -Math.PI * 0.75],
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
  // 10. Detailed MP Security Processing Bunker (`securityDropZone`: (26, 0, -15), radius 8.5)
  // ============================================================================
  const securityDropZone: TipZoneInfo = {
    center: new THREE.Vector3(26, 0, -15),
    radius: 8.5,
  };
  {
    // Concrete turnaround bay strictly south of South Security Concourse edge (z = -16..-5)
    addPavedApron(26, -10.5, 18, 11, 0x676f79, 0.008);

    const mpGroup = new THREE.Group();
    const oliveConcreteMat = flatMat(0x556050, 0.82, 0.08, {
      map: getCommercialWallTexture(2, 1),
    });
    const darkSteelMat = flatMat(0x283038, 0.48, 0.52);
    const hazardMat = flatMat(0xfacc15, 0.5, 0.22);
    const obsGlassMat = flatMat(0x38bdf8, 0.16, 0.4);
    const dishMat = flatMat(0xd1d5db, 0.5, 0.35);

    // Main MP Security Processing Bunker centered at (26, -7.5) -> spans x: 20.5..31.5, z: -10.1..-4.9
    const bunkerBody = new THREE.Mesh(new THREE.BoxGeometry(11.0, 4.4, 5.2), oliveConcreteMat);
    bunkerBody.position.set(26, 2.2, -7.5);
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.45, 5.8), flatMat(0x6b7280, 0.9));
    plinth.position.set(26, 0.225, -7.5);
    const roofParapet = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.55, 5.7), darkSteelMat);
    roofParapet.position.set(26, 4.65, -7.5);
    const hazardTrim = new THREE.Mesh(new THREE.BoxGeometry(11.2, 0.36, 5.4), hazardMat);
    hazardTrim.position.set(26, 4.15, -7.5);

    // Observation windows & recessed steel entry door facing South Security Concourse (-Z side at z = -10.1)
    const obsWindowL = new THREE.Mesh(new THREE.BoxGeometry(3.1, 1.25, 0.2), obsGlassMat);
    obsWindowL.position.set(22.9, 2.55, -10.12);
    const obsWindowR = new THREE.Mesh(new THREE.BoxGeometry(3.1, 1.25, 0.2), obsGlassMat);
    obsWindowR.position.set(29.1, 2.55, -10.12);
    const doorRecess = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.55, 0.3), darkSteelMat);
    doorRecess.position.set(26, 1.35, -10.05);
    const doorCanopy = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.24, 1.4), darkSteelMat);
    doorCanopy.position.set(26, 2.95, -10.7);

    // Rooftop comms dish + mast + twin floodlight stanchions
    const dishMast = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 2.2, 8), darkSteelMat);
    dishMast.position.set(29.2, 5.9, -7.5);
    const dishBowl = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 0.2, 0.45, 12), dishMat);
    dishBowl.position.set(29.2, 7.1, -7.8);
    dishBowl.rotation.x = -0.65;
    const dishFeed = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.85, 6), darkSteelMat);
    dishFeed.position.set(29.2, 7.35, -8.2);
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
    for (const fx of [22.0, 30.0]) {
      const pole = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.2, 0.24), darkSteelMat);
      pole.position.set(fx, 5.4, -9.8);
      mpGroup.add(pole);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.34, 0.32), floodMat);
      lamp.position.set(fx, 6.0, -10.0);
      lamp.userData.noMerge = true;
      staticCastersGroup.add(lamp);
    }

    // Solid physics collider for the MP Bunker
    addStaticBoxCollider(world, groundMaterial, 26, 2.4, -7.5, 11.2, 4.8, 5.4);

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
      new THREE.BoxGeometry(9.2, 1.6, 0.28),
      new THREE.MeshBasicMaterial({ map: mpSignTex ?? undefined, color: mpSignTex ? 0xffffff : 0xfacc15 })
    );
    mpSign.position.set(26, 5.7, -10.25);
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
      new THREE.PlaneGeometry(10.5, 3.2),
      new THREE.MeshBasicMaterial({ map: bayStencilTex ?? undefined, color: bayStencilTex ? 0xffffff : 0xfacc15 })
    );
    bayStencil.rotation.x = -Math.PI / 2;
    bayStencil.rotation.z = Math.PI;
    bayStencil.position.set(26, 0.028, -13.8);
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

  // 11A. HANGAR 18 — UFO RECOVERY (-36, -50, 26 x 30, open South & North mouths)
  buildArchedHangar({
    id: 'hangar_18',
    label: 'Hangar 18 — UFO Recovery',
    signTitle: 'HANGAR 18 — UFO RECOVERY',
    signSub: 'PROTOTYPE SAUCER BAY • CLEARANCE OMEGA',
    centerX: -36,
    centerZ: -50,
    width: 26,
    length: 30,
    closedNorthWall: false,
    accentColor: 0x39ff14,
    accentHex: '#39ff14',
  });
  hangars.push({
    id: 'hangar_18',
    label: 'Hangar 18 — UFO Recovery',
    centerX: -36,
    centerZ: -50,
    width: 26,
    length: 30,
    roadAxis: 'z',
    ufoX: -36,
    ufoZ: -50,
  });

  // Illuminated Landing Cradle inside Hangar 18 at (-36, 0, -50) for the ONE Flyable UFO
  {
    const cradleRing = new THREE.Mesh(
      new THREE.RingGeometry(4.4, 5.2, 28),
      new THREE.MeshBasicMaterial({ color: 0x39ff14, side: THREE.DoubleSide })
    );
    cradleRing.rotation.x = -Math.PI / 2;
    cradleRing.position.set(-36, 0.032, -50);
    cradleRing.userData.noMerge = true;
    staticGroundGroup.add(cradleRing);

    const cradleInner = new THREE.Mesh(
      new THREE.RingGeometry(2.2, 2.55, 24),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, side: THREE.DoubleSide })
    );
    cradleInner.rotation.x = -Math.PI / 2;
    cradleInner.position.set(-36, 0.033, -50);
    cradleInner.userData.noMerge = true;
    staticGroundGroup.add(cradleInner);
  }

  // 11E. HANGAR 09 — OUTDOOR BIO-SPECIMEN CONTAINMENT (CTHULHU HANGAR, +96, -50, 22 x 24, open South mouth & 10m x 10m breakable roof hatch!)
  {
    const h9Cx = 96;
    const h9Cz = -50;
    const h9W = 22;
    const h9L = 24;
    const h9HalfW = h9W / 2; // 11 (x: 85..107)
    const h9HalfL = h9L / 2; // 12 (z: -62..-38)
    const wallH = 8.4;
    const wallT = 1.4;
    const roofY = 8.8; // Roof collar slab spans y = 8.4..9.2
    const roofT = 0.8;
    const hatchHalf = 5.0; // Clean central 10m x 10m roof hatch opening at (96, 8.8, -50)

    reserveCenter(h9Cx, h9Cz, h9W + 4, h9L + 4);

    const h9Group = new THREE.Group();
    const wallMat = flatMat(0x6e7874, 0.8, 0.22, {
      map: getCommercialWallTexture(4, 2),
    });
    const roofMat = flatMat(0x47524f, 0.72, 0.32, {
      map: getRoofTexture('corrugated', 4, 4),
    });
    const ribMat = flatMat(0x283034, 0.52, 0.55);
    const hazardMat = flatMat(0xfacc15, 0.5, 0.22);
    const bioAccentMat = flatMat(0x22c55e, 0.4, 0.25, {
      emissive: 0x22c55e,
      emissiveIntensity: 0.42,
    });

    // Solid West (x=85.7) & East (x=106.3) structural walls + exterior buttress ribs
    for (const side of [-1, 1] as const) {
      const wx = h9Cx + side * (h9HalfW - wallT / 2);
      const wall = new THREE.Mesh(new THREE.BoxGeometry(wallT, wallH, h9L), wallMat);
      wall.position.set(wx, wallH / 2, h9Cz);
      h9Group.add(wall);
      addStaticBoxCollider(world, groundMaterial, wx, wallH / 2, h9Cz, wallT, wallH, h9L);

      for (let z = h9Cz - h9HalfL + 3; z <= h9Cz + h9HalfL - 3; z += 6.0) {
        const buttress = new THREE.Mesh(new THREE.BoxGeometry(0.6, wallH + 0.4, 0.75), ribMat);
        buttress.position.set(h9Cx + side * (h9HalfW + 0.2), wallH / 2 + 0.1, z);
        h9Group.add(buttress);
      }
    }

    // Solid North back wall (z = -61.3)
    const northWallZ = h9Cz - h9HalfL + wallT / 2;
    const northWall = new THREE.Mesh(new THREE.BoxGeometry(h9W, wallH, wallT), wallMat);
    northWall.position.set(h9Cx, wallH / 2, northWallZ);
    h9Group.add(northWall);
    addStaticBoxCollider(world, groundMaterial, h9Cx, wallH / 2, northWallZ, h9W, wallH, wallT);

    // Framed 4-section roof collar leaving a clean central 10m x 10m opening (x: 91..101, z: -55..-45) at y = 8.8
    // for area51.ts to mount the breakable roof panel that Cthulhu smashes straight through!
    const roofOverhang = 0.4;
    const outerHalfW = h9HalfW + roofOverhang; // 11.4
    const outerHalfL = h9HalfL + roofOverhang; // 12.4
    const sideWingW = outerHalfW - hatchHalf; // 6.4
    const endBridgeL = outerHalfL - hatchHalf; // 7.4

    const westWingX = h9Cx - hatchHalf - sideWingW / 2; // 87.8
    const eastWingX = h9Cx + hatchHalf + sideWingW / 2; // 104.2
    const northBridgeZ = h9Cz - hatchHalf - endBridgeL / 2; // -58.7
    const southBridgeZ = h9Cz + hatchHalf + endBridgeL / 2; // -41.3

    const roofWest = new THREE.Mesh(new THREE.BoxGeometry(sideWingW, roofT, outerHalfL * 2), roofMat);
    roofWest.position.set(westWingX, roofY, h9Cz);
    const roofEast = new THREE.Mesh(new THREE.BoxGeometry(sideWingW, roofT, outerHalfL * 2), roofMat);
    roofEast.position.set(eastWingX, roofY, h9Cz);
    const roofNorth = new THREE.Mesh(new THREE.BoxGeometry(hatchHalf * 2, roofT, endBridgeL), roofMat);
    roofNorth.position.set(h9Cx, roofY, northBridgeZ);
    const roofSouth = new THREE.Mesh(new THREE.BoxGeometry(hatchHalf * 2, roofT, endBridgeL), roofMat);
    roofSouth.position.set(h9Cx, roofY, southBridgeZ);
    h9Group.add(roofWest, roofEast, roofNorth, roofSouth);

    addStaticBoxCollider(world, groundMaterial, westWingX, roofY, h9Cz, sideWingW, roofT, outerHalfL * 2);
    addStaticBoxCollider(world, groundMaterial, eastWingX, roofY, h9Cz, sideWingW, roofT, outerHalfL * 2);
    addStaticBoxCollider(world, groundMaterial, h9Cx, roofY, northBridgeZ, hatchHalf * 2, roofT, endBridgeL);
    addStaticBoxCollider(world, groundMaterial, h9Cx, roofY, southBridgeZ, hatchHalf * 2, roofT, endBridgeL);

    // Reinforced blast-hatch collar rim framing the 10m x 10m roof opening
    const rimY = roofY + roofT / 2 + 0.18;
    const rimN = new THREE.Mesh(new THREE.BoxGeometry(hatchHalf * 2 + 1.0, 0.36, 0.5), hazardMat);
    rimN.position.set(h9Cx, rimY, h9Cz - hatchHalf - 0.25);
    const rimS = new THREE.Mesh(new THREE.BoxGeometry(hatchHalf * 2 + 1.0, 0.36, 0.5), hazardMat);
    rimS.position.set(h9Cx, rimY, h9Cz + hatchHalf + 0.25);
    const rimW = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.36, hatchHalf * 2), hazardMat);
    rimW.position.set(h9Cx - hatchHalf - 0.25, rimY, h9Cz);
    const rimE = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.36, hatchHalf * 2), hazardMat);
    rimE.position.set(h9Cx + hatchHalf + 0.25, rimY, h9Cz);
    h9Group.add(rimN, rimS, rimW, rimE);

    // Bio-containment glowing emerald trim strip above the open South mouth (z = -38)
    const mouthTrim = new THREE.Mesh(new THREE.BoxGeometry(h9W + 0.6, 0.5, 0.6), bioAccentMat);
    mouthTrim.position.set(h9Cx, wallH + 0.2, h9Cz + h9HalfL + 0.15);
    h9Group.add(mouthTrim);

    // Illuminated Hangar 09 Overhead Sign facing South (+Z toward South Security Concourse z = -22)
    const h9SignTex = getSignTexture(
      'hangar_sign_hangar_09_cthulhu',
      'HANGAR 09 — BIO-SPECIMEN CONTAINMENT',
      'CLASS-OMEGA SPECIMEN • DO NOT PRESS RED BUTTON',
      '#0b1d14',
      '#22c55e',
      '#4ade80',
      '#facc15'
    );
    const h9Sign = new THREE.Mesh(
      new THREE.BoxGeometry(17.2, 2.5, 0.36),
      new THREE.MeshBasicMaterial({ map: h9SignTex ?? undefined, color: h9SignTex ? 0xffffff : 0x22c55e })
    );
    h9Sign.position.set(h9Cx, wallH + 1.85, h9Cz + h9HalfL + 0.5);
    h9Sign.userData.noMerge = true;
    staticCastersGroup.add(h9Sign);

    // Hazard entry threshold stripe & containment stasis floor ring inside Hangar 09
    const h9HazardTex = getHazardStripeTexture('h9_entry_hazard', '#facc15', '#18181b', 6, 1);
    const h9Threshold = new THREE.Mesh(
      new THREE.PlaneGeometry(18.0, 1.05),
      new THREE.MeshBasicMaterial({ map: h9HazardTex ?? undefined, color: h9HazardTex ? 0xffffff : 0xfacc15 })
    );
    h9Threshold.rotation.x = -Math.PI / 2;
    h9Threshold.position.set(h9Cx, 0.026, h9Cz + h9HalfL + 0.55);
    h9Threshold.userData.noMerge = true;
    staticGroundGroup.add(h9Threshold);

    const h9FloorRing = new THREE.Mesh(
      new THREE.RingGeometry(4.3, 4.9, 28),
      new THREE.MeshBasicMaterial({ color: 0x22c55e, side: THREE.DoubleSide })
    );
    h9FloorRing.rotation.x = -Math.PI / 2;
    h9FloorRing.position.set(h9Cx, 0.026, h9Cz);
    h9FloorRing.userData.noMerge = true;
    staticGroundGroup.add(h9FloorRing);

    mergeTexturedChildren(h9Group, { castShadow: true, receiveShadow: true });
    mergeStaticChildren(h9Group, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(h9Group);

    hangars.push({
      id: 'hangar_09_cthulhu',
      label: 'Hangar 09 — Bio-Specimen Containment',
      centerX: h9Cx,
      centerZ: h9Cz,
      width: h9W,
      length: h9L,
      roadAxis: 'z',
      ufoX: h9Cx,
      ufoZ: h9Cz,
    });
  }

  // 11B. HANGAR 51 — WORMHOLE DIVISION (STARGATE HANGAR, +36, -50, 26 x 30, closed North back wall!)
  const hangar51CheckpointPos = new THREE.Vector3(36, 0, -28);
  buildArchedHangar({
    id: 'hangar_51',
    label: 'Hangar 51 — Wormhole Division',
    signTitle: 'HANGAR 51 — WORMHOLE DIVISION',
    signSub: 'INTERSTELLAR STARGATE PORTAL BAY',
    centerX: 36,
    centerZ: -50,
    width: 26,
    length: 30,
    closedNorthWall: true,
    accentColor: 0x00f5ff,
    accentHex: '#00f5ff',
  });
  hangars.push({
    id: 'hangar_51',
    label: 'Hangar 51 — Wormhole Division',
    centerX: 36,
    centerZ: -50,
    width: 26,
    length: 30,
    roadAxis: 'z',
    ufoX: 36,
    ufoZ: -50,
  });

  // Visible Hangar 51 Security Checkpoint (Guard Booth + Striped Barrier Frame right outside South entrance!)
  {
    const cpGroup = new THREE.Group();
    const boothWallMat = flatMat(0x4b5563, 0.72, 0.25);
    const steelMat = flatMat(0x1f2937, 0.48, 0.55);
    const glassMat = flatMat(0x38bdf8, 0.16, 0.35);
    const hazardTex = getHazardStripeTexture('h51_cp_hazard', '#facc15', '#18181b', 4, 1);
    const hazardMat = new THREE.MeshBasicMaterial({ map: hazardTex ?? undefined, color: hazardTex ? 0xffffff : 0xfacc15 });

    // West Security Guard Booth flanking Hangar 51's South entrance at (27.6, -30.6)
    const boothBody = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.1, 3.4), boothWallMat);
    boothBody.position.set(27.6, 1.55, -30.6);
    const boothRoof = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.35, 3.9), steelMat);
    boothRoof.position.set(27.6, 3.25, -30.6);
    const boothWin = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.05, 3.48), glassMat);
    boothWin.position.set(27.6, 2.05, -30.6);
    const boothRoadWin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.05, 2.4), glassMat);
    boothRoadWin.position.set(29.22, 2.05, -30.6);
    cpGroup.add(boothBody, boothRoof, boothWin, boothRoadWin);
    addStaticBoxCollider(world, groundMaterial, 27.6, 1.65, -30.6, 3.3, 3.3, 3.5);

    // East Gate Stanchion Post at (44.4, -30.6)
    const eastPost = new THREE.Mesh(new THREE.BoxGeometry(1.1, 6.4, 1.1), steelMat);
    eastPost.position.set(44.4, 3.2, -30.6);
    const westPost = new THREE.Mesh(new THREE.BoxGeometry(0.75, 3.4, 0.75), steelMat);
    westPost.position.set(27.6, 4.9, -30.6);
    // Overhead Striped Barrier Frame Beam (clearance y = 6.0m so truck drives straight through!)
    const headerBeam = new THREE.Mesh(new THREE.BoxGeometry(17.8, 0.85, 0.95), steelMat);
    headerBeam.position.set(36, 6.45, -30.6);
    // Raised Striped Barrier Arm beside booth (visibly explains alien security screening!)
    const barrierPivot = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.15, 0.55), flatMat(0xfacc15, 0.5, 0.2));
    barrierPivot.position.set(29.7, 0.58, -29.2);
    cpGroup.add(eastPost, westPost, headerBeam, barrierPivot);
    addStaticBoxCollider(world, groundMaterial, 44.4, 3.2, -30.6, 1.1, 6.4, 1.1);

    const barrierArm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 4.6, 0.18), hazardMat);
    barrierArm.position.set(30.4, 2.85, -29.2);
    barrierArm.rotation.z = -0.32;
    barrierArm.userData.noMerge = true;
    staticCastersGroup.add(barrierArm);

    const cpStrip = new THREE.Mesh(new THREE.PlaneGeometry(14.0, 1.1), hazardMat);
    cpStrip.rotation.x = -Math.PI / 2;
    cpStrip.position.set(36, 0.029, -28.4);
    cpStrip.userData.noMerge = true;
    staticGroundGroup.add(cpStrip);

    const cpSignTex = getSignTexture(
      'h51_checkpoint_sign',
      'STARGATE SECURITY CHECKPOINT',
      'NO UNAUTHORIZED ALIENS • VEHICLE SCREENING',
      '#0b1622',
      '#00f5ff',
      '#00f5ff',
      '#facc15'
    );
    const cpSign = new THREE.Mesh(
      new THREE.BoxGeometry(14.6, 1.75, 0.3),
      new THREE.MeshBasicMaterial({ map: cpSignTex ?? undefined, color: cpSignTex ? 0xffffff : 0x00f5ff })
    );
    cpSign.position.set(36, 6.65, -30.0);
    cpSign.userData.noMerge = true;
    staticCastersGroup.add(cpSign);

    reserveCenter(27.6, -30.6, 4.5, 4.5);
    reserveCenter(44.4, -30.6, 3.0, 3.0);
    mergeStaticChildren(cpGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(cpGroup);
  }

  // Glowing cyan approach chevron guides leading straight into Stargate A at (36, 0, -55)
  for (let z = -31; z >= -50; z -= 4.75) {
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(5.5, 0.55),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff })
    );
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(36, 0.03, z);
    strip.userData.noMerge = true;
    staticGroundGroup.add(strip);
  }

  // 11C. HANGAR 23 — HELIO-VORTEX GARBAGE INCINERATOR LAB (-36, -106, 26 x 34, closed reinforced North wall!)
  buildArchedHangar({
    id: 'hangar_23',
    label: 'Hangar 23 — Helio-Vortex Lab',
    signTitle: 'HANGAR 23 — HELIO-VORTEX LAB',
    signSub: 'GARBAGE INCINERATOR & PLASMA BEAM RANGE',
    centerX: -36,
    centerZ: -106,
    width: 26,
    length: 34,
    closedNorthWall: true,
    accentColor: 0x10b981,
    accentHex: '#34d399',
  });
  hangars.push({
    id: 'hangar_23',
    label: 'Hangar 23 — Helio-Vortex Lab',
    centerX: -36,
    centerZ: -106,
    width: 26,
    length: 34,
    roadAxis: 'z',
    ufoX: -36,
    ufoZ: -106,
  });

  // Shielded Target Plate inside Hangar 23 at (-36, 0, -121.0) behind energyBeamTargetPos (-36, 0, -119)
  {
    const targetGroup = new THREE.Group();
    const shieldMat = flatMat(0x283038, 0.45, 0.65);
    const scorchMat = flatMat(0x111827, 0.85, 0.2);
    const shieldPlate = new THREE.Mesh(new THREE.BoxGeometry(8.6, 5.2, 1.2), shieldMat);
    shieldPlate.position.set(-36, 2.6, -121.0);
    const scorchRing = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.0, 0.24, 16), scorchMat);
    scorchRing.rotation.x = Math.PI / 2;
    scorchRing.position.set(-36, 2.6, -120.3);
    targetGroup.add(shieldPlate, scorchRing);
    mergeStaticChildren(targetGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(targetGroup);

    const bullseye = new THREE.Mesh(
      new THREE.RingGeometry(1.2, 1.55, 18),
      new THREE.MeshBasicMaterial({ color: 0x00ff88, side: THREE.DoubleSide })
    );
    bullseye.position.set(-36, 2.6, -120.14);
    bullseye.userData.noMerge = true;
    staticCastersGroup.add(bullseye);
    addStaticBoxCollider(world, groundMaterial, -36, 2.6, -121.0, 8.6, 5.2, 1.2);
  }

  // 11D. SINGULARITY REACTOR — BLACK HOLE LAB (+36, -106) — FULL-SPAN SOLID ROOF DECK (width 28 x length 30, y = 9.2)!
  {
    reserveCenter(36, -106, 30, 32);
    const bhGroup = new THREE.Group();
    const obsidianMat = flatMat(0x1f1d2e, 0.46, 0.58);
    const titaniumMat = flatMat(0x464b5e, 0.5, 0.55);
    const roofDeckMat = flatMat(0x28253a, 0.55, 0.48, {
      map: getRoofTexture('corrugated', 4, 4),
    });
    const purpleGlowMat = new THREE.MeshBasicMaterial({ color: 0xc026d3 });
    const skylightGlowMat = new THREE.MeshBasicMaterial({ color: 0xe879f9, side: THREE.DoubleSide });
    const violetTrimMat = flatMat(0x9333ea, 0.35, 0.3, {
      emissive: 0x9333ea,
      emissiveIntensity: 0.65,
    });

    // Solid full-height West (x=22.8), East (x=49.2), and North (z=-120.2) armored walls rising right up to y = 9.0!
    const westWall = new THREE.Mesh(new THREE.BoxGeometry(1.6, 9.0, 30.0), obsidianMat);
    westWall.position.set(22.8, 4.5, -106);
    const eastWall = new THREE.Mesh(new THREE.BoxGeometry(1.6, 9.0, 30.0), obsidianMat);
    eastWall.position.set(49.2, 4.5, -106);
    const northWall = new THREE.Mesh(new THREE.BoxGeometry(28.0, 9.0, 1.6), obsidianMat);
    northWall.position.set(36, 4.5, -120.2);

    // Glowing horizontal purple containment bands wrapping the outer & inner walls
    const westTrim = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.48, 30.2), violetTrimMat);
    westTrim.position.set(22.8, 7.6, -106);
    const eastTrim = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.48, 30.2), violetTrimMat);
    eastTrim.position.set(49.2, 7.6, -106);
    const northTrim = new THREE.Mesh(new THREE.BoxGeometry(28.2, 0.48, 1.78), violetTrimMat);
    northTrim.position.set(36, 7.6, -120.2);

    // COMPLETE FULL-SPAN SOLID ROOF DECK covering the ENTIRE Black Hole Lab (width = 28, length = 30, y = 9.2)!
    const fullRoofDeck = new THREE.Mesh(new THREE.BoxGeometry(28.0, 0.85, 30.0), roofDeckMat);
    fullRoofDeck.position.set(36, 9.2, -106);
    // Raised armored roof parapet fascia around all 4 edges
    const parapetW = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.85, 30.4), titaniumMat);
    parapetW.position.set(22.2, 9.85, -106);
    const parapetE = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.85, 30.4), titaniumMat);
    parapetE.position.set(49.8, 9.85, -106);
    const parapetN = new THREE.Mesh(new THREE.BoxGeometry(28.4, 0.85, 0.8), titaniumMat);
    parapetN.position.set(36, 9.85, -120.8);
    const parapetS = new THREE.Mesh(new THREE.BoxGeometry(28.4, 1.15, 1.0), titaniumMat);
    parapetS.position.set(36, 9.85, -91.2);

    // Structural steel ceiling trusses spanning cleanly inside the lab beneath the roof deck!
    for (const tz of [-117, -112, -107, -102, -97, -92]) {
      const truss = new THREE.Mesh(new THREE.BoxGeometry(25.2, 0.52, 0.58), titaniumMat);
      truss.position.set(36, 8.52, tz);
      bhGroup.add(truss);
    }

    // Glowing Violet Skylight Strips visible from BOTH outside (top of roof) and inside (ceiling underside)!
    for (const sx of [29.5, 36.0, 42.5]) {
      const skyTop = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 24.0), skylightGlowMat);
      skyTop.rotation.x = -Math.PI / 2;
      skyTop.position.set(sx, 9.65, -106);
      skyTop.userData.noMerge = true;
      staticCastersGroup.add(skyTop);

      const skyUnder = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 24.0), skylightGlowMat);
      skyUnder.rotation.x = Math.PI / 2;
      skyUnder.position.set(sx, 8.75, -106);
      skyUnder.userData.noMerge = true;
      staticCastersGroup.add(skyUnder);
    }

    // Twin tall purple-glowing front entrance pylons framing the South entrance at z = -91.0
    for (const px of [23.0, 49.0]) {
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(2.2, 11.4, 2.2), titaniumMat);
      pylon.position.set(px, 5.7, -91.0);
      const pylonStrip = new THREE.Mesh(new THREE.BoxGeometry(0.42, 10.2, 2.38), purpleGlowMat);
      pylonStrip.position.set(px, 5.7, -91.0);
      pylonStrip.userData.noMerge = true;
      staticCastersGroup.add(pylonStrip);

      const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.95, 0), purpleGlowMat);
      orb.position.set(px, 12.2, -91.0);
      orb.userData.noMerge = true;
      staticCastersGroup.add(orb);

      bhGroup.add(pylon);
      addStaticBoxCollider(world, groundMaterial, px, 5.7, -91.0, 2.2, 11.4, 2.2);
    }

    bhGroup.add(
      westWall,
      eastWall,
      northWall,
      westTrim,
      eastTrim,
      northTrim,
      fullRoofDeck,
      parapetW,
      parapetE,
      parapetN,
      parapetS
    );

    // Solid physics colliders for all 3 walls AND the full-span roof deck (so Mech lands cleanly on top!)
    addStaticBoxCollider(world, groundMaterial, 22.8, 4.5, -106, 1.6, 9.0, 30.0);
    addStaticBoxCollider(world, groundMaterial, 49.2, 4.5, -106, 1.6, 9.0, 30.0);
    addStaticBoxCollider(world, groundMaterial, 36, 4.5, -120.2, 28.0, 9.0, 1.6);
    addStaticBoxCollider(world, groundMaterial, 36, 9.2, -106, 28.4, 1.0, 30.4);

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
    bhSign.position.set(36, 10.7, -90.4);
    bhSign.userData.noMerge = true;
    staticCastersGroup.add(bhSign);

    // Glowing purple floor chevrons leading straight from Mid Research Concourse (z=-78) to (36, -106)
    for (let z = -85; z >= -101; z -= 4.0) {
      const chev = new THREE.Mesh(
        new THREE.PlaneGeometry(5.6, 0.65),
        purpleGlowMat
      );
      chev.rotation.x = -Math.PI / 2;
      chev.position.set(36, 0.032, z);
      chev.userData.noMerge = true;
      staticGroundGroup.add(chev);
    }

    mergeTexturedChildren(bhGroup, { castShadow: true, receiveShadow: true });
    mergeStaticChildren(bhGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(bhGroup);
  }

  // ============================================================================
  // 12. Base Pads & Zones (Dedicated Anti-Grav Bay OFF THE ROAD, Smuggler Drop, Bio-Lab Containment)
  // ============================================================================

  // 12A. Dedicated Anti-Gravity Research Bay in West Experimental Courtyard ((-96, 0, -106), OFF THE ROAD!)
  {
    addPavedApron(-96, -106, 24, 24, 0x676f79, 0.008);

    const agGroup = new THREE.Group();
    const wallConcreteMat = flatMat(0x4b5563, 0.78, 0.18);
    const steelMat = flatMat(0x28313b, 0.48, 0.54);
    const hazardYellowMat = flatMat(0xfacc15, 0.5, 0.22);
    const consoleMat = flatMat(0x1e293b, 0.55, 0.45);
    const screenMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff });

    // Glowing cyan Anti-Gravity field containment rings centered at (-96, 0, -106)
    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(7.2, 8.2, 32),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, side: THREE.DoubleSide })
    );
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.set(-96, 0.03, -106);
    outerRing.userData.noMerge = true;
    staticGroundGroup.add(outerRing);

    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(3.5, 4.1, 24),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.set(-96, 0.031, -106);
    innerRing.userData.noMerge = true;
    staticGroundGroup.add(innerRing);

    // Low Hazard Containment Walls framing North (z=-117.5), South (z=-94.5) & West (x=-107.5) — open East toward West Taxiway!
    const northWall = new THREE.Mesh(new THREE.BoxGeometry(23.6, 1.35, 0.9), wallConcreteMat);
    northWall.position.set(-96, 0.675, -117.5);
    const southWall = new THREE.Mesh(new THREE.BoxGeometry(23.6, 1.35, 0.9), wallConcreteMat);
    southWall.position.set(-96, 0.675, -94.5);
    const westWall = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.55, 23.8), wallConcreteMat);
    westWall.position.set(-107.5, 0.775, -106);
    const northCap = new THREE.Mesh(new THREE.BoxGeometry(23.7, 0.22, 0.98), hazardYellowMat);
    northCap.position.set(-96, 1.44, -117.5);
    const southCap = new THREE.Mesh(new THREE.BoxGeometry(23.7, 0.22, 0.98), hazardYellowMat);
    southCap.position.set(-96, 1.44, -94.5);
    const westCap = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.22, 23.9), hazardYellowMat);
    westCap.position.set(-107.5, 1.64, -106);
    agGroup.add(northWall, southWall, westWall, northCap, southCap, westCap);

    addStaticBoxCollider(world, groundMaterial, -96, 0.75, -117.5, 23.6, 1.5, 0.95);
    addStaticBoxCollider(world, groundMaterial, -96, 0.75, -94.5, 23.6, 1.5, 0.95);
    addStaticBoxCollider(world, groundMaterial, -107.5, 0.85, -106, 0.95, 1.7, 23.8);

    // Overhead Steel Gantry Arch spanning the East entrance mouth at x = -84.6 (clearance y = 6.8m!)
    for (const gz of [-114.5, -97.5]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.9, 7.6, 0.9), steelMat);
      col.position.set(-84.6, 3.8, gz);
      agGroup.add(col);
      addStaticBoxCollider(world, groundMaterial, -84.6, 3.8, gz, 0.95, 7.6, 0.95);
    }
    const gantryBeam = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.1, 18.2), steelMat);
    gantryBeam.position.set(-84.6, 7.4, -106);
    agGroup.add(gantryBeam);

    // Control Console Desk neatly tucked near South-East corner at (-87.5, -96.5) beside facility bin (-86, -100)
    const consoleDesk = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.3, 1.2), consoleMat);
    consoleDesk.position.set(-87.5, 0.65, -96.5);
    agGroup.add(consoleDesk);
    addStaticBoxCollider(world, groundMaterial, -87.5, 0.65, -96.5, 2.6, 1.3, 1.2);
    const consoleScreen = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 0.65), screenMat);
    consoleScreen.position.set(-87.5, 1.38, -97.12);
    consoleScreen.rotation.y = Math.PI;
    consoleScreen.rotation.x = -0.35;
    consoleScreen.userData.noMerge = true;
    staticCastersGroup.add(consoleScreen);

    const agSignTex = getSignTexture(
      'antigrav_bay_sign',
      'ANTI-GRAVITY RESEARCH BAY',
      'ZERO-G LEVITATION FIELD • CAUTION',
      '#0b1d26',
      '#00f5ff',
      '#00f5ff',
      '#fde047'
    );
    const agSign = new THREE.Mesh(
      new THREE.BoxGeometry(13.6, 2.0, 0.34),
      new THREE.MeshBasicMaterial({ map: agSignTex ?? undefined, color: agSignTex ? 0xffffff : 0x00f5ff })
    );
    agSign.position.set(-83.9, 7.5, -106);
    agSign.rotation.y = Math.PI / 2;
    agSign.userData.noMerge = true;
    staticCastersGroup.add(agSign);

    mergeStaticChildren(agGroup, { castShadow: true, receiveShadow: true });
    staticCastersGroup.add(agGroup);
  }

  // 12B. Discreet Smuggler Drop-Off (`smuggleDropZone`: (-96, 0, -50), radius 9.0, ZERO blocking fences!)
  const smuggleDropZone: TipZoneInfo = {
    center: new THREE.Vector3(-96, 0, -50),
    radius: 9.0,
  };
  {
    addPavedApron(-96, -50, 20, 20, 0x5d646d, 0.008);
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
    stencil.position.set(-96, 0.028, -50);
    stencil.userData.noMerge = true;
    staticGroundGroup.add(stencil);

    // Decorative cargo crates neatly tucked along the West edge (x = -106.5, zero road/zone obstruction!)
    const crateGroup = new THREE.Group();
    const crateMatA = flatMat(0x6b705c, 0.85, 0.08);
    const crateMatB = flatMat(0xa98467, 0.88, 0.05);
    const crates: ReadonlyArray<[number, number, number, number, number]> = [
      [-106.5, -44.5, 2.6, 2.0, 2.6],
      [-106.5, -48.0, 2.4, 2.6, 3.2],
      [-106.5, -54.5, 2.8, 2.2, 3.0],
      [-104.2, -57.0, 2.2, 1.6, 2.2],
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

  // 12C. Bio-Lab Containment Bunker (`containmentZone`: (+96, 0, -106), radius 11.0)
  //      (Note: Alien smuggling drop-off has moved strictly to Planet Xenon-9!)
  const containmentZone: TipZoneInfo = {
    center: new THREE.Vector3(96, 0, -106),
    radius: 11.0,
  };
  {
    addPavedApron(96, -106, 24, 24, 0x5c636d, 0.008);

    const bioHazardTex = getHazardStripeTexture('bio_hazard', '#facc15', '#18181b', 6, 1);
    for (const side of [-1, 1] as const) {
      const stripe = new THREE.Mesh(
        new THREE.PlaneGeometry(18.0, 1.0),
        new THREE.MeshBasicMaterial({ map: bioHazardTex ?? undefined, color: bioHazardTex ? 0xffffff : 0xfacc15 })
      );
      stripe.rotation.x = -Math.PI / 2;
      stripe.position.set(96, 0.028, -106 + side * 10.5);
      stripe.userData.noMerge = true;
      staticGroundGroup.add(stripe);
    }

    // Hazmat Bunker Facade along East edge (x = +108..+116, 8m clear of East fence x = +124!)
    const bioGroup = new THREE.Group();
    const bunkerMat = flatMat(0x78827a, 0.8, 0.12, {
      map: getCommercialWallTexture(3, 1.5),
    });
    const trimYellow = flatMat(0xfacc15, 0.5, 0.2);
    const steelMat = flatMat(0x2d3748, 0.5, 0.5);

    const bunker = new THREE.Mesh(new THREE.BoxGeometry(8.0, 6.2, 20.0), bunkerMat);
    bunker.position.set(112, 3.1, -106);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(8.3, 0.55, 20.3), trimYellow);
    trim.position.set(112, 5.8, -106);
    const airlock = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.6, 4.4), steelMat);
    airlock.position.set(107.9, 1.8, -106);
    bioGroup.add(bunker, trim, airlock);
    addStaticBoxCollider(world, groundMaterial, 112, 3.1, -106, 8.0, 6.2, 20.0);

    // Glowing green bio-containment cylinder tanks flanking the airlock
    const bioTankMat = new THREE.MeshBasicMaterial({ color: 0x39ff14 });
    for (const tz of [-112.5, -99.5]) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 3.8, 12), bioTankMat);
      tank.position.set(107.4, 2.2, tz);
      tank.userData.noMerge = true;
      staticCastersGroup.add(tank);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.45, 12), steelMat);
      cap.position.set(107.4, 4.2, tz);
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
    bioSign.position.set(107.8, 7.2, -106);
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
      [-15, -30.5, 0],
      [15, -30.5, 0],
      [-15, -69.5, Math.PI],
      [15, -69.5, Math.PI],
      [-15, -86.5, 0],
      [15, -86.5, 0],
      [-15, -123.5, Math.PI],
      [15, -123.5, Math.PI],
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
  // 15. ALIEN PLANET MINI-NEIGHBOURHOOD — "PLANET XENON-9" (center: (0, 0, -1800), halfExtent: 84)
  // ============================================================================
  const xenonCz = ALIEN_PLANET_CENTER_Z;
  const alienPlanetBinSpawns: Array<{ x: number; z: number; yaw: number }> = [
    { x: -53, z: xenonCz + 20, yaw: Math.PI / 2 },
    { x: 53, z: xenonCz + 20, yaw: -Math.PI / 2 },
    { x: -53, z: xenonCz - 22, yaw: Math.PI / 2 },
    { x: 53, z: xenonCz - 22, yaw: -Math.PI / 2 },
  ];

  const alienPlanetAlienSpawns: Array<{ x: number; z: number }> = [
    { x: -16, z: xenonCz + 14 },
    { x: 16, z: xenonCz + 14 },
    { x: -16, z: xenonCz - 14 },
    { x: 16, z: xenonCz - 14 },
    { x: -54, z: xenonCz },
    { x: 54, z: xenonCz },
    { x: -24, z: xenonCz - 52 },
    { x: 24, z: xenonCz - 52 },
  ];

  // Hidden UFO Tractor-Beam Blueprints alcove tucked behind North-West Alien Dome Pod (-66, -1824)
  const ufoBlueprintsPos = new THREE.Vector3(-68, 0, xenonCz - 38); // (-68, 0, -1838)
  // Planet Xenon-9 Alien Smuggling Drop-Off right on the open Xenon-9 arrival plaza
  const alienDropZone: TipZoneInfo = {
    center: new THREE.Vector3(0, 0, xenonCz + 32), // (0, 0, -1768)
    radius: 13.5,
  };

  {
    const cx = ALIEN_PLANET_CENTER_X;
    const cz = ALIEN_PLANET_CENTER_Z;
    const half = ALIEN_PLANET_HALF_EXTENT;

    // 15A. Alien Regolith Ground Sheet (190 x 190 centered at (0, 0.006, -1800))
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
    alienGround.position.set(cx, 0.006, cz);
    alienGround.receiveShadow = true;
    alienGround.userData.noMerge = true;
    alienPlanetGroup.add(alienGround);

    // 15B. Alien Obsidian Glowing Roads (Arrival Blvd + Alien Ring Loop + Central Plaza + Arrival Drop Plaza)
    const obsidianRoadMat = flatMat(0x161229, 0.62, 0.34);
    const cyanEdgeMat = new THREE.MeshBasicMaterial({ color: 0x00f5ff });
    const magentaEdgeMat = new THREE.MeshBasicMaterial({ color: 0xe879f9 });
    const alienGreenMat = new THREE.MeshBasicMaterial({ color: 0x39ff14, side: THREE.DoubleSide });

    const addAlienRoad = (
      rx1: number,
      rz1: number,
      rx2: number,
      rz2: number,
      width: number,
      crossings: readonly number[] = []
    ): void => {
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

      const roadY = isNS ? 0.02 : 0.032;
      const stripY = roadY + 0.008;

      const slab = new THREE.Mesh(
        new THREE.PlaneGeometry(isNS ? width : totalLen, isNS ? totalLen : width),
        obsidianRoadMat
      );
      slab.rotation.x = -Math.PI / 2;
      slab.position.set(mx, roadY, mz);
      slab.receiveShadow = true;
      slab.userData.noMerge = true;
      alienPlanetGroup.add(slab);

      // Glowing bioluminescent cyan edge strips trimmed cleanly around crossings
      const minA = (isNS ? Math.min(rz1, rz2) : Math.min(rx1, rx2)) + 2.0;
      const maxA = (isNS ? Math.max(rz1, rz2) : Math.max(rx1, rx2)) - 2.0;
      const sortedC = [...crossings].sort((a, b) => a - b);
      const intervals: Array<[number, number]> = [];
      let cursor = minA;
      for (let i = 0; i < sortedC.length; i++) {
        const g0 = sortedC[i] - (halfW + 1.2);
        const g1 = sortedC[i] + (halfW + 1.2);
        if (g0 > cursor + 0.8) intervals.push([cursor, Math.min(g0, maxA)]);
        cursor = Math.max(cursor, g1);
        if (cursor >= maxA) break;
      }
      if (maxA > cursor + 0.8) intervals.push([cursor, maxA]);

      for (const [s0, s1] of intervals) {
        const segLen = s1 - s0;
        const segMid = (s0 + s1) / 2;
        for (const side of [-1, 1] as const) {
          const strip = new THREE.Mesh(
            new THREE.PlaneGeometry(isNS ? 0.28 : segLen, isNS ? segLen : 0.28),
            cyanEdgeMat
          );
          strip.rotation.x = -Math.PI / 2;
          strip.position.set(
            isNS ? mx + side * (halfW - 0.45) : segMid,
            stripY,
            isNS ? segMid : mz + side * (halfW - 0.45)
          );
          strip.userData.noMerge = true;
          alienPlanetGroup.add(strip);
        }
      }
    };

    // Arrival Boulevard: x = 0, z = -1732..-1800 (width 14m, unobstructed straight North from Stargate B!)
    addAlienRoad(0, cz + 68, 0, cz, 14, [cz + 44]);
    // Wide smooth Alien Ring Loop around (0, -1800)
    addAlienRoad(-46, cz + 44, -46, cz - 44, 12, [cz + 44, cz - 44]);
    addAlienRoad(46, cz + 44, 46, cz - 44, 12, [cz + 44, cz - 44]);
    addAlienRoad(-46, cz + 44, 46, cz + 44, 12, [-46, 0, 46]);
    addAlienRoad(-46, cz - 44, 46, cz - 44, 12, [-46, 46]);

    // Glowing Alien Smuggling Drop-Off Arrival Plaza at (0, 0, -1768)
    const dropDisc = new THREE.Mesh(new THREE.CircleGeometry(12.2, 28), obsidianRoadMat);
    dropDisc.rotation.x = -Math.PI / 2;
    dropDisc.position.set(alienDropZone.center.x, 0.044, alienDropZone.center.z);
    dropDisc.receiveShadow = true;
    dropDisc.userData.noMerge = true;
    alienPlanetGroup.add(dropDisc);

    const dropOuterCyanRing = new THREE.Mesh(
      new THREE.RingGeometry(8.6, 9.8, 36),
      new THREE.MeshBasicMaterial({ color: 0x00f5ff, side: THREE.DoubleSide })
    );
    dropOuterCyanRing.rotation.x = -Math.PI / 2;
    dropOuterCyanRing.position.set(alienDropZone.center.x, 0.052, alienDropZone.center.z);
    dropOuterCyanRing.userData.noMerge = true;
    alienPlanetGroup.add(dropOuterCyanRing);

    const dropInnerGreenRing = new THREE.Mesh(
      new THREE.RingGeometry(5.8, 6.8, 32),
      alienGreenMat
    );
    dropInnerGreenRing.rotation.x = -Math.PI / 2;
    dropInnerGreenRing.position.set(alienDropZone.center.x, 0.054, alienDropZone.center.z);
    dropInnerGreenRing.userData.noMerge = true;
    alienPlanetGroup.add(dropInnerGreenRing);

    const dropGlowCore = new THREE.Mesh(
      new THREE.CircleGeometry(5.7, 32),
      new THREE.MeshBasicMaterial({
        color: 0x39ff14,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
      })
    );
    dropGlowCore.rotation.x = -Math.PI / 2;
    dropGlowCore.position.set(alienDropZone.center.x, 0.049, alienDropZone.center.z);
    dropGlowCore.userData.noMerge = true;
    alienPlanetGroup.add(dropGlowCore);
    reserveCenter(alienDropZone.center.x, alienDropZone.center.z, 24, 24);

    // Glowing Central Alien Plaza Disc around Central Spire at (0, -1800)
    const plazaDisc = new THREE.Mesh(
      new THREE.CircleGeometry(15.5, 24),
      obsidianRoadMat
    );
    plazaDisc.rotation.x = -Math.PI / 2;
    plazaDisc.position.set(0, 0.044, cz);
    plazaDisc.receiveShadow = true;
    plazaDisc.userData.noMerge = true;
    alienPlanetGroup.add(plazaDisc);

    const plazaRing = new THREE.Mesh(
      new THREE.RingGeometry(14.5, 15.2, 32),
      magentaEdgeMat
    );
    plazaRing.rotation.x = -Math.PI / 2;
    plazaRing.position.set(0, 0.052, cz);
    plazaRing.userData.noMerge = true;
    alienPlanetGroup.add(plazaRing);
    reserveCenter(0, cz, 34, 34);

    // Reserve Stargate B arrival area (0, -1732) + clear south margin
    reserveCenter(0, cz + 68, 22, 22);

    // 15C. Perimeter Glowing Basalt & Crystal Canyon Walls (±84m with SOLID boundary colliders!)
    const canyonGroup = new THREE.Group();
    const basaltMat = flatMat(0x2a2146, 0.86, 0.14);
    const basaltDarkMat = flatMat(0x1b1433, 0.9, 0.12);
    const crystalCyanMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const crystalMagMat = new THREE.MeshBasicMaterial({ color: 0xd946ef });

    // 4 solid perimeter physics walls so players/vehicles can NEVER drive off Planet Xenon-9!
    addStaticBoxCollider(world, groundMaterial, cx, 7.0, cz - half - 1.5, half * 2 + 8, 14.0, 3.0);
    addStaticBoxCollider(world, groundMaterial, cx, 7.0, cz + half + 1.5, half * 2 + 8, 14.0, 3.0);
    addStaticBoxCollider(world, groundMaterial, cx - half - 1.5, 7.0, cz, 3.0, 14.0, half * 2 + 8);
    addStaticBoxCollider(world, groundMaterial, cx + half + 1.5, 7.0, cz, 3.0, 14.0, half * 2 + 8);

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

    // 15D. Alien Architecture — 6 Alien Dome Pods + SOLID Central Alien Spire Monument + Arrival Obelisks + Hidden Crystal Alcove!
    const alienArchGroup = new THREE.Group();
    const domeMetalMat = flatMat(0x4c3f7a, 0.36, 0.62);
    const domeBaseMat = flatMat(0x282042, 0.5, 0.5);
    const tealGlowMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });

    const domeCoords: ReadonlyArray<[number, number]> = [
      [-66, cz + 24],
      [-66, cz - 24], // North-West Alien Dome Pod (hides the glowing Tractor-Beam Blueprints crystal alcove behind it!)
      [66, cz + 24],
      [66, cz - 24],
      [-24, cz - 64],
      [24, cz - 64],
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

    // Hidden Mysterious Glowing Alien Crystal Alcove behind North-West Dome at (-68, 0, -1838)
    // Open walking path on South-East side around the NW dome!
    {
      const ax = ufoBlueprintsPos.x;
      const az = ufoBlueprintsPos.z;
      reserveCenter(ax, az, 12, 12);

      // Glowing alien floor rune ring under the hidden blueprints pickup spot
      const runeRing = new THREE.Mesh(
        new THREE.RingGeometry(2.1, 2.65, 24),
        new THREE.MeshBasicMaterial({ color: 0x00f5ff, side: THREE.DoubleSide })
      );
      runeRing.rotation.x = -Math.PI / 2;
      runeRing.position.set(ax, 0.032, az);
      runeRing.userData.noMerge = true;
      alienPlanetGroup.add(runeRing);

      const runeInner = new THREE.Mesh(
        new THREE.CircleGeometry(2.05, 24),
        new THREE.MeshBasicMaterial({
          color: 0x2dd4bf,
          transparent: true,
          opacity: 0.22,
          side: THREE.DoubleSide,
        })
      );
      runeInner.rotation.x = -Math.PI / 2;
      runeInner.position.set(ax, 0.028, az);
      runeInner.userData.noMerge = true;
      alienPlanetGroup.add(runeInner);

      // Crescent of tall basalt spires & glowing cyan/emerald crystal formations framing NW/N/W of the alcove
      const alcoveStones: ReadonlyArray<[number, number, number, number, boolean]> = [
        [-4.2, -3.2, 5.4, 1.35, true],
        [-2.2, -4.6, 6.2, 1.45, false],
        [0.4, -4.8, 5.6, 1.25, true],
        [2.8, -3.8, 4.4, 1.15, false],
        [-4.8, -0.6, 4.8, 1.25, false],
        [-4.2, 2.0, 3.8, 1.05, true],
      ];
      for (const [ox, oz, h, rad, isCyan] of alcoveStones) {
        const rock = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.55, rad, h, 6), basaltDarkMat);
        rock.position.set(ax + ox, h / 2 - 0.2, az + oz);
        alienArchGroup.add(rock);

        const crystal = new THREE.Mesh(
          new THREE.ConeGeometry(rad * 0.45, h * 0.72, 5),
          isCyan ? crystalCyanMat : tealGlowMat
        );
        crystal.position.set(ax + ox * 0.86, h * 0.55, az + oz * 0.86);
        crystal.rotation.z = -ox * 0.06;
        crystal.rotation.x = oz * 0.06;
        crystal.userData.noMerge = true;
        alienPlanetGroup.add(crystal);
      }
    }

    // SOLID Glowing Central Alien Spire Monument at (0, 0, -1800)
    // Sturdy COLLISION_GROUPS.STATIC physics box collider: halfExtents (2.9, 9.0, 2.9) centered at (0, 9.0, -1800)!
    {
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.6, 1.6, 8), domeBaseMat);
      plinth.position.set(0, 0.8, cz);
      const obelisk = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 2.6, 16.5, 6), domeMetalMat);
      obelisk.position.set(0, 9.8, cz);
      const tip = new THREE.Mesh(new THREE.OctahedronGeometry(2.2, 0), crystalCyanMat);
      tip.position.set(0, 20.0, cz);
      tip.userData.noMerge = true;
      alienPlanetGroup.add(tip);

      for (const ry of [6.5, 11.5, 16.0]) {
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(3.6 - (ry - 6.5) * 0.12, 0.18, 6, 22),
          ry === 11.5 ? crystalMagMat : crystalCyanMat
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.set(0, ry, cz);
        ring.userData.noMerge = true;
        alienPlanetGroup.add(ring);
      }

      alienArchGroup.add(plinth, obelisk);
      addStaticBoxCollider(world, groundMaterial, 0, 9.0, cz, 5.8, 18.0, 5.8);
    }

    // Twin Crystalline Arrival Obelisks flanking the arrival boulevard vista at (-22, -1736) and (+22, -1736)
    for (const ox of [-22, 22]) {
      reserveCenter(ox, cz + 64, 8, 8);
      const base = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.4, 3.2), domeBaseMat);
      base.position.set(ox, 0.7, cz + 64);
      const crystal = new THREE.Mesh(new THREE.ConeGeometry(1.6, 10.5, 5), domeMetalMat);
      crystal.position.set(ox, 6.6, cz + 64);
      const glowTip = new THREE.Mesh(new THREE.OctahedronGeometry(1.05, 0), crystalMagMat);
      glowTip.position.set(ox, 12.6, cz + 64);
      glowTip.userData.noMerge = true;
      alienPlanetGroup.add(glowTip);
      alienArchGroup.add(base, crystal);
      addStaticBoxCollider(world, groundMaterial, ox, 4.0, cz + 64, 3.4, 8.0, 3.4);
    }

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
  // 16. Optimize & Add Separated Earth & Alien Planet Scene Groups (ZERO Cross-Visibility!)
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

  earthWorldGroup.add(staticGroundGroup);
  earthWorldGroup.add(staticCastersGroup);
  scene.add(earthWorldGroup);
  scene.add(alienPlanetGroup);

  // ============================================================================
  // 17. Assemble Exact Area51Info & SuburbLayout Return Object
  // ============================================================================
  const laserGates: Area51LaserGateSpawn[] = [
    { id: 'gate_central_s', x: 0, z: -36, spanAxis: 'x', spanWidth: 12.6, phaseOffset: 0.0, cyclePeriod: 8.5 },
    { id: 'gate_west', x: -72, z: -50, spanAxis: 'x', spanWidth: 12.6, phaseOffset: 2.2, cyclePeriod: 8.5 },
    { id: 'gate_east', x: 72, z: -50, spanAxis: 'x', spanWidth: 12.6, phaseOffset: 4.4, cyclePeriod: 8.5 },
    { id: 'gate_central_n', x: 0, z: -106, spanAxis: 'x', spanWidth: 12.6, phaseOffset: 6.1, cyclePeriod: 8.5 },
  ];

  // 10 Dedicated Radioactive Facility Bins placed across EVERY experimental tech area inside the Secure Base
  const facilityBinSpawns: Array<{ x: number; z: number; yaw: number }> = [
    // 2 staged cleanly right beside Hangar 23's Fuel Bay entrance (outside the 3.4m Fuel Bay so it starts empty!)
    { x: -24.5, z: -87.5, yaw: 0 },
    { x: -23.0, z: -90.5, yaw: -Math.PI / 2 },
    // 2 around the Black Hole Lab
    { x: 25, z: -102, yaw: Math.PI / 2 },
    { x: 47, z: -102, yaw: -Math.PI / 2 },
    // 1 beside the Anti-Grav Bay consoles (+ the floating antiGravBinSpawn at (-96, -106)!)
    { x: -86, z: -100, yaw: Math.PI },
    // 2 around Hangar 18 / Alien Lab
    { x: -22, z: -40, yaw: Math.PI / 2 },
    { x: -52, z: -46, yaw: -Math.PI / 2 },
    // 1 outside Hangar 51 Stargate Checkpoint
    { x: 24, z: -30, yaw: 0 },
    // 2 at Bio-Lab Containment & Checkpoint Plaza
    { x: 88, z: -102, yaw: Math.PI / 2 },
    { x: -16, z: -16, yaw: 0 },
  ];

  // 12 Radioactive Barrels placed cleanly in neat clusters beside hangars, containment pad, and disposal pit
  const barrelSpawns: Array<{ x: number; z: number }> = [
    // Hangar 18 West flank cluster
    { x: -53, z: -44 },
    { x: -53, z: -46.5 },
    { x: -55, z: -45.2 },
    // Hangar 23 West flank cluster
    { x: -53, z: -100 },
    { x: -53, z: -102.5 },
    { x: -55, z: -101.2 },
    // Bio-Lab Containment Pad North-East cluster
    { x: 102, z: -96 },
    { x: 104.2, z: -96 },
    { x: 103.1, z: -94.2 },
    // Classified Disposal Pit cluster (inside dump bay apron, off driving center)
    { x: 48.5, z: 128 },
    { x: 48.5, z: 130.4 },
    { x: 67.5, z: 129.2 },
  ];

  const stargateA = new THREE.Vector3(36, 0, -55);
  const stargateB = new THREE.Vector3(0, 0, xenonCz + 68); // (0, 0, -1732)

  const alienPlanet: Area51AlienPlanetInfo = {
    centerX: ALIEN_PLANET_CENTER_X,
    centerZ: ALIEN_PLANET_CENTER_Z,
    halfExtent: ALIEN_PLANET_HALF_EXTENT,
    stargatePos: stargateB.clone(),
    stargateYaw: Math.PI,
    binSpawns: alienPlanetBinSpawns,
    alienSpawns: alienPlanetAlienSpawns,
    ufoBlueprintsPos,
    alienDropZone,
  };

  const area51: Area51Info = {
    enabled: true,
    hangars,
    laserGates,
    barrelSpawns,
    miniUfoSpawns: [], // Single UFO model only!
    securityFenceZ: 0,
    secureZoneBounds: { minX: -124, maxX: 124, minZ: -152, maxZ: 0 },
    checkpointPos: new THREE.Vector3(0, 0, 0),
    hangar51CheckpointPos,
    stargateA,
    stargateB,
    stargateAYaw: 0,
    stargateBYaw: Math.PI,
    energyBeamPos: new THREE.Vector3(-36, 0, -96),
    energyBeamTargetPos: new THREE.Vector3(-36, 0, -119),
    antiGravPadPos: new THREE.Vector3(-96, 0, -106),
    antiGravBinSpawn: { x: -96, z: -106 },
    blackHoleGenPos: new THREE.Vector3(36, 0, -106),
    flyableUfoSpawn: new THREE.Vector3(-36, 0, -50),
    smuggleDropZone,
    securityDropZone,
    facilityBinSpawns,
    alienPlanet,
    earthWorldGroup,
    alienPlanetGroup,
  };

  // Point launchPadZone strictly to Planet Xenon-9's alienDropZone so Alien drop-off is exclusively off-world!
  const launchPadZone: TipZoneInfo = alienDropZone;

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
    changeRooms,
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
