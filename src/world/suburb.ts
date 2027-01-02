import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeStaticChildren } from '../utils/optimize';
import {
  getAsphaltTexture,
  getFootpathTexture,
  getLawnGrassTexture,
  getWaterRippleTexture,
} from '../utils/textures';
import {
  getCommercialWallTexture,
  getHouseWallTexture,
  getRoofTexture,
  getTreeBarkTexture,
  getTreeFoliageTexture,
  mergeTexturedChildren,
} from './textures';
import { createArea51World } from './area51Layout';
import {
  AlpineInfo,
  Area51HangarInfo,
  Area51Info,
  Area51LaserGateSpawn,
  BuildingDoorway,
  COLLISION_GROUPS,
  DestructibleSpawn,
  HousePlot,
  NeighborhoodId,
  OceanInfo,
  OutfitChangeRoomInfo,
  ParkedCarSpawn,
  PoliceStationInfo,
  PondZoneInfo,
  RoadNode,
  RoadSegment,
  SandTrapZone,
  SuburbLayout,
  TaxiZoneInfo,
  TipZoneInfo,
} from '../types';

// 2x3 Multi-block suburban grid + North Civic District:
// 3 N-S avenues at x = -76, 0, +76 (width 12m => edges ±82, ±70, ±6)
// 4 E-W streets at z = -148 (Civic Blvd), -76 (North St), 0 (Mid St), +76 (South St)
const ROAD_X_COORDS = [-76, 0, 76] as const;
const ROAD_Z_COORDS = [-148, -76, 0, 76] as const;
const ROAD_WIDTH = 12;
const ROAD_HALF_W = ROAD_WIDTH / 2; // 6
const ROAD_WEST_EDGE = -76 - ROAD_HALF_W; // -82
const ROAD_EAST_EDGE = 76 + ROAD_HALF_W; // +82
const ROAD_NORTH_EDGE = -148 - ROAD_HALF_W; // -154
const ROAD_SOUTH_EDGE = 76 + ROAD_HALF_W; // +82
const WORLD_HALF_EXTENT = 172;

interface HouseSpec {
  kerbX: number;
  kerbZ: number;
  lotNormal: [number, number, number];
  wallColor: number;
  roofColor: number;
  width: number;
  depth: number;
  height: number;
}

// 22 Suburban House Plots: 14 outer ring + 8 inner residential (NE & SE blocks)
// Note: streetTangent is always derived as (lotNormal.z, 0, -lotNormal.x) so driving
// along streetTangent always puts the kerb & bins on the truck's +X (right) side!
const HOUSE_SPECS: HouseSpec[] = [
  // --- East Outer Ring (kerb x = +82, driving -Z, bins on +X right) ---
  // House 0 sits immediately ahead-right of truck spawn (79.1, 0.05, 48)!
  {
    kerbX: 82,
    kerbZ: 40,
    lotNormal: [1, 0, 0],
    wallColor: 0xfff3d6,
    roofColor: 0xc94a38,
    width: 10.4,
    depth: 8.6,
    height: 4.6,
  },
  {
    kerbX: 82,
    kerbZ: 18,
    lotNormal: [1, 0, 0],
    wallColor: 0xd9f0e1,
    roofColor: 0x455a64,
    width: 10.6,
    depth: 8.8,
    height: 4.9,
  },
  {
    kerbX: 82,
    kerbZ: -20,
    lotNormal: [1, 0, 0],
    wallColor: 0xffd9cc,
    roofColor: 0x8d4a32,
    width: 9.8,
    depth: 8.4,
    height: 4.5,
  },
  {
    kerbX: 82,
    kerbZ: -48,
    lotNormal: [1, 0, 0],
    wallColor: 0xe6e8fa,
    roofColor: 0x4a5568,
    width: 10.2,
    depth: 8.6,
    height: 4.7,
  },

  // --- North Civic District Outer Flanks (relocated clear of School & Hospital blocks!) ---
  // East Ave North Outer (kerb x = +82, driving -Z, bins on +X right)
  {
    kerbX: 82,
    kerbZ: -98,
    lotNormal: [1, 0, 0],
    wallColor: 0xdbe9ff,
    roofColor: 0x37474f,
    width: 10.0,
    depth: 8.5,
    height: 4.8,
  },
  {
    kerbX: 82,
    kerbZ: -126,
    lotNormal: [1, 0, 0],
    wallColor: 0xfff0b8,
    roofColor: 0xb5533c,
    width: 10.4,
    depth: 8.6,
    height: 4.6,
  },
  // West Ave North Outer (kerb x = -82, driving +Z, bins on +X right)
  {
    kerbX: -82,
    kerbZ: -131,
    lotNormal: [-1, 0, 0],
    wallColor: 0xf6e2f5,
    roofColor: 0x5c4d7d,
    width: 9.8,
    depth: 8.4,
    height: 4.5,
  },
  {
    kerbX: -82,
    kerbZ: -112,
    lotNormal: [-1, 0, 0],
    wallColor: 0xffdfd3,
    roofColor: 0xc8553d,
    width: 10.0,
    depth: 8.4,
    height: 4.6,
  },
  {
    kerbX: -82,
    kerbZ: -93,
    lotNormal: [-1, 0, 0],
    wallColor: 0xe4f7d8,
    roofColor: 0x3f6a58,
    width: 10.2,
    depth: 8.5,
    height: 4.7,
  },

  // --- West Outer Ring (kerb x = -82, driving +Z, bins on +X right) ---
  {
    kerbX: -82,
    kerbZ: -48,
    lotNormal: [-1, 0, 0],
    wallColor: 0xffe4b5,
    roofColor: 0xa44a3f,
    width: 10.2,
    depth: 8.6,
    height: 5.0,
  },
  {
    kerbX: -82,
    kerbZ: -20,
    lotNormal: [-1, 0, 0],
    wallColor: 0xd4f1f4,
    roofColor: 0x415a77,
    width: 9.8,
    depth: 8.4,
    height: 4.5,
  },
  {
    kerbX: -82,
    kerbZ: 20,
    lotNormal: [-1, 0, 0],
    wallColor: 0xfaebd7,
    roofColor: 0x7b4f9d,
    width: 10.0,
    depth: 8.5,
    height: 4.6,
  },
  {
    kerbX: -82,
    kerbZ: 48,
    lotNormal: [-1, 0, 0],
    wallColor: 0xe8f5cf,
    roofColor: 0x3d6b59,
    width: 9.8,
    depth: 8.3,
    height: 4.5,
  },

  // --- South-Central Outer Ring (kerb z = +82, driving +X; clear of Police Station & Tip Depot!) ---
  {
    kerbX: -15,
    kerbZ: 82,
    lotNormal: [0, 0, 1],
    wallColor: 0xe2f3dc,
    roofColor: 0x4a5759,
    width: 10.0,
    depth: 8.5,
    height: 4.8,
  },

  // --- NE Inner Residential Block (x in 6..70, z in -70..-6) ---
  {
    kerbX: 70,
    kerbZ: -24,
    lotNormal: [-1, 0, 0],
    wallColor: 0xfff1cc,
    roofColor: 0xbc4749,
    width: 9.8,
    depth: 8.2,
    height: 4.5,
  },
  {
    kerbX: 70,
    kerbZ: -52,
    lotNormal: [-1, 0, 0],
    wallColor: 0xd8f3dc,
    roofColor: 0x355070,
    width: 10.0,
    depth: 8.4,
    height: 4.8,
  },
  {
    kerbX: 6,
    kerbZ: -52,
    lotNormal: [1, 0, 0],
    wallColor: 0xfde2e4,
    roofColor: 0x6d597a,
    width: 9.8,
    depth: 8.2,
    height: 4.6,
  },
  {
    kerbX: 6,
    kerbZ: -24,
    lotNormal: [1, 0, 0],
    wallColor: 0xe0f4ff,
    roofColor: 0x2b6cb0,
    width: 10.0,
    depth: 8.4,
    height: 4.5,
  },

  // --- SE Inner Residential Block (x in 6..70, z in +6..+70) ---
  {
    kerbX: 70,
    kerbZ: 24,
    lotNormal: [-1, 0, 0],
    wallColor: 0xffe8d6,
    roofColor: 0xa44a3f,
    width: 9.8,
    depth: 8.2,
    height: 4.6,
  },
  {
    kerbX: 70,
    kerbZ: 52,
    lotNormal: [-1, 0, 0],
    wallColor: 0xe9f5db,
    roofColor: 0x457b9d,
    width: 10.2,
    depth: 8.4,
    height: 4.7,
  },
  {
    kerbX: 6,
    kerbZ: 52,
    lotNormal: [1, 0, 0],
    wallColor: 0xfff3b0,
    roofColor: 0xb56576,
    width: 9.8,
    depth: 8.2,
    height: 4.5,
  },
  {
    kerbX: 6,
    kerbZ: 24,
    lotNormal: [1, 0, 0],
    wallColor: 0xdbe7e4,
    roofColor: 0x3d405b,
    width: 10.0,
    depth: 8.4,
    height: 4.8,
  },
];

// Bayside Heights narrow single-lane residential laneway width & centerlines
const BAYSIDE_LANEWAY_WIDTH = 7.2;
const BAYSIDE_LANEWAY_HALF_W = BAYSIDE_LANEWAY_WIDTH / 2; // 3.6
const BAYSIDE_LANEWAY_ZS = [-38, 38] as const;

// 22 Coastal Pastel House Plots for Bayside Heights:
// - ZERO houses on East Outer (x > 82) so the golden beach & turquoise ocean stay 100% open!
// - 4 oceanfront houses along East Ave inner kerb (x = 70) facing East toward the bay
// - 8 tight-alley houses along the two 7.2m single-lane residential laneways (z = -38 and z = +38)
// - 10 coastal flank houses along West Ave outer & South-Central outer
const BAYSIDE_HOUSE_SPECS: HouseSpec[] = [
  // --- SE Block: Oceanfront East Ave (Index 0 sits ahead-right of Bayside spawn!) ---
  {
    kerbX: 70,
    kerbZ: 20,
    lotNormal: [-1, 0, 0],
    wallColor: 0xfaf8f2, // Crisp white stucco
    roofColor: 0x1e88a8, // Coastal turquoise
    width: 9.8,
    depth: 8.2,
    height: 4.7,
  },
  {
    kerbX: 70,
    kerbZ: 56,
    lotNormal: [-1, 0, 0],
    wallColor: 0xd2f3ea, // Pastel seafoam
    roofColor: 0xe07a5f, // Coastal terracotta
    width: 10.0,
    depth: 8.2,
    height: 4.8,
  },
  // --- SE Single-Lane Narrow Laneway (z = +38, width 7.2m -> kerbs at 34.4 and 41.6) ---
  {
    kerbX: 20,
    kerbZ: 34.4,
    lotNormal: [0, 0, -1],
    wallColor: 0xd8effc, // Coastal sky
    roofColor: 0xe07a5f, // Terracotta
    width: 9.6,
    depth: 8.0,
    height: 4.5,
  },
  {
    kerbX: 38,
    kerbZ: 34.4,
    lotNormal: [0, 0, -1],
    wallColor: 0xf7efe2, // Warm alabaster
    roofColor: 0x2a9d8f, // Coastal teal-turquoise
    width: 9.8,
    depth: 8.0,
    height: 4.6,
  },
  {
    kerbX: 20,
    kerbZ: 41.6,
    lotNormal: [0, 0, 1],
    wallColor: 0xf5e5c0, // Sunlit sandstone
    roofColor: 0x3d5a80, // Ocean slate
    width: 9.6,
    depth: 8.0,
    height: 4.7,
  },
  {
    kerbX: 38,
    kerbZ: 41.6,
    lotNormal: [0, 0, 1],
    wallColor: 0xffd6c2, // Soft coral
    roofColor: 0x1e88a8, // Turquoise
    width: 9.8,
    depth: 8.0,
    height: 4.5,
  },

  // --- NE Block: Oceanfront East Ave (facing the boardwalk & ocean!) ---
  {
    kerbX: 70,
    kerbZ: -20,
    lotNormal: [-1, 0, 0],
    wallColor: 0xf7efe2, // Warm alabaster
    roofColor: 0xe07a5f, // Terracotta
    width: 9.8,
    depth: 8.2,
    height: 4.8,
  },
  {
    kerbX: 70,
    kerbZ: -56,
    lotNormal: [-1, 0, 0],
    wallColor: 0xd8effc, // Coastal sky
    roofColor: 0x2a9d8f, // Coastal teal-turquoise
    width: 10.0,
    depth: 8.2,
    height: 4.6,
  },
  // --- NE Single-Lane Narrow Laneway (z = -38, width 7.2m -> kerbs at -41.6 and -34.4) ---
  {
    kerbX: 20,
    kerbZ: -41.6,
    lotNormal: [0, 0, -1],
    wallColor: 0xffd6c2, // Soft coral
    roofColor: 0x2a9d8f, // Coastal teal
    width: 9.6,
    depth: 8.0,
    height: 4.6,
  },
  {
    kerbX: 38,
    kerbZ: -41.6,
    lotNormal: [0, 0, -1],
    wallColor: 0xd2f3ea, // Pastel seafoam
    roofColor: 0xd4a373, // Warm sandstone-terracotta
    width: 9.8,
    depth: 8.0,
    height: 4.7,
  },
  {
    kerbX: 20,
    kerbZ: -34.4,
    lotNormal: [0, 0, 1],
    wallColor: 0xfaf8f2, // Crisp white stucco
    roofColor: 0x3d5a80, // Ocean slate
    width: 9.6,
    depth: 8.0,
    height: 4.5,
  },
  {
    kerbX: 38,
    kerbZ: -34.4,
    lotNormal: [0, 0, 1],
    wallColor: 0xf5e5c0, // Sunlit sandstone
    roofColor: 0x1e88a8, // Turquoise
    width: 9.8,
    depth: 8.0,
    height: 4.8,
  },

  // --- West Ave North Civic Outer Flank (kerb x = -82) ---
  {
    kerbX: -82,
    kerbZ: -131,
    lotNormal: [-1, 0, 0],
    wallColor: 0xfaf8f2, // Crisp white stucco
    roofColor: 0xe07a5f, // Terracotta
    width: 10.0,
    depth: 8.4,
    height: 4.6,
  },
  {
    kerbX: -82,
    kerbZ: -112,
    lotNormal: [-1, 0, 0],
    wallColor: 0xffd6c2, // Soft coral
    roofColor: 0x1e88a8, // Turquoise
    width: 9.8,
    depth: 8.4,
    height: 4.7,
  },
  {
    kerbX: -82,
    kerbZ: -93,
    lotNormal: [-1, 0, 0],
    wallColor: 0xf5e5c0, // Sunlit sandstone
    roofColor: 0x3d5a80, // Ocean slate
    width: 10.0,
    depth: 8.4,
    height: 4.5,
  },

  // --- West Ave Main Outer Flank (kerb x = -82, 6 coastal villas) ---
  {
    kerbX: -82,
    kerbZ: -57,
    lotNormal: [-1, 0, 0],
    wallColor: 0xd2f3ea, // Pastel seafoam
    roofColor: 0xe07a5f, // Terracotta
    width: 10.0,
    depth: 8.4,
    height: 4.8,
  },
  {
    kerbX: -82,
    kerbZ: -38,
    lotNormal: [-1, 0, 0],
    wallColor: 0xf7efe2, // Warm alabaster
    roofColor: 0x2a9d8f, // Coastal teal
    width: 9.8,
    depth: 8.4,
    height: 4.6,
  },
  {
    kerbX: -82,
    kerbZ: -19,
    lotNormal: [-1, 0, 0],
    wallColor: 0xd8effc, // Coastal sky
    roofColor: 0xd4a373, // Sandstone-terracotta
    width: 10.0,
    depth: 8.4,
    height: 4.5,
  },
  {
    kerbX: -82,
    kerbZ: 19,
    lotNormal: [-1, 0, 0],
    wallColor: 0xfaf8f2, // Crisp white stucco
    roofColor: 0x1e88a8, // Turquoise
    width: 10.0,
    depth: 8.4,
    height: 4.7,
  },
  {
    kerbX: -82,
    kerbZ: 38,
    lotNormal: [-1, 0, 0],
    wallColor: 0xffd6c2, // Soft coral
    roofColor: 0x3d5a80, // Ocean slate
    width: 9.8,
    depth: 8.4,
    height: 4.6,
  },
  {
    kerbX: -82,
    kerbZ: 57,
    lotNormal: [-1, 0, 0],
    wallColor: 0xf5e5c0, // Sunlit sandstone
    roofColor: 0x2a9d8f, // Coastal teal
    width: 10.0,
    depth: 8.4,
    height: 4.8,
  },

  // --- South-Central Outer Flank (clear of Police Station & Tip Depot!) ---
  {
    kerbX: -15,
    kerbZ: 82,
    lotNormal: [0, 0, 1],
    wallColor: 0xd2f3ea, // Pastel seafoam
    roofColor: 0xe07a5f, // Terracotta
    width: 10.0,
    depth: 8.4,
    height: 4.7,
  },
];

// Indices of the 7 Bayside house plots that have a parked car blocking their wheelie bin
const BAYSIDE_BLOCKED_BIN_HOUSE_INDICES = new Set<number>([1, 2, 5, 7, 9, 14, 18]);

// 22 Alpine Timber Chalet Plots for Mt. Snowy Alpine Resort:
// - ZERO houses East of x = 82 so Ski Patrol Lodge, Ski Lift Base & Ski Mountain Slope stay 100% open!
// - Warm timber chalet wood walls (0x6b4423, 0x7c5130, 0x5c3d2e, 0x8c5e3c, 0x4e3629)
// - Snowy slate / crimson / forest steep alpine roofs
const ALPINE_HOUSE_SPECS: HouseSpec[] = [
  // --- SE Block East Side (Index 0 sits close to Alpine Council Depot spawn!) ---
  { kerbX: 70, kerbZ: 57, lotNormal: [-1, 0, 0], wallColor: 0x6b4423, roofColor: 0x9b2226, width: 10.0, depth: 8.4, height: 4.8 },
  { kerbX: 70, kerbZ: 38, lotNormal: [-1, 0, 0], wallColor: 0x7c5130, roofColor: 0x2f3e46, width: 9.8, depth: 8.2, height: 4.6 },
  { kerbX: 70, kerbZ: 19, lotNormal: [-1, 0, 0], wallColor: 0x5c3d2e, roofColor: 0x2d6a4f, width: 10.2, depth: 8.4, height: 4.9 },
  // --- SE Block West Side ---
  { kerbX: 6, kerbZ: 19, lotNormal: [1, 0, 0], wallColor: 0x8c5e3c, roofColor: 0x3d405b, width: 9.8, depth: 8.2, height: 4.7 },
  { kerbX: 6, kerbZ: 38, lotNormal: [1, 0, 0], wallColor: 0x4e3629, roofColor: 0x7f1d1d, width: 10.0, depth: 8.4, height: 4.8 },
  { kerbX: 6, kerbZ: 57, lotNormal: [1, 0, 0], wallColor: 0x6b4423, roofColor: 0x1b4332, width: 9.8, depth: 8.2, height: 4.6 },

  // --- NE Block East Side (facing the Ski Patrol Lodge & Ski Mountain Slope!) ---
  { kerbX: 70, kerbZ: -19, lotNormal: [-1, 0, 0], wallColor: 0x7c5130, roofColor: 0x9b2226, width: 10.0, depth: 8.4, height: 4.8 },
  { kerbX: 70, kerbZ: -38, lotNormal: [-1, 0, 0], wallColor: 0x5c3d2e, roofColor: 0x2f3e46, width: 9.8, depth: 8.2, height: 4.7 },
  { kerbX: 70, kerbZ: -57, lotNormal: [-1, 0, 0], wallColor: 0x8c5e3c, roofColor: 0x2d6a4f, width: 10.2, depth: 8.4, height: 4.9 },
  // --- NE Block West Side ---
  { kerbX: 6, kerbZ: -57, lotNormal: [1, 0, 0], wallColor: 0x4e3629, roofColor: 0x3d405b, width: 9.8, depth: 8.2, height: 4.6 },
  { kerbX: 6, kerbZ: -38, lotNormal: [1, 0, 0], wallColor: 0x6b4423, roofColor: 0x7f1d1d, width: 10.0, depth: 8.4, height: 4.8 },
  { kerbX: 6, kerbZ: -19, lotNormal: [1, 0, 0], wallColor: 0x7c5130, roofColor: 0x1b4332, width: 9.8, depth: 8.2, height: 4.7 },

  // --- West Ave North Civic Outer Flank (kerb x = -82) ---
  { kerbX: -82, kerbZ: -131, lotNormal: [-1, 0, 0], wallColor: 0x5c3d2e, roofColor: 0x9b2226, width: 10.0, depth: 8.4, height: 4.8 },
  { kerbX: -82, kerbZ: -112, lotNormal: [-1, 0, 0], wallColor: 0x8c5e3c, roofColor: 0x2f3e46, width: 9.8, depth: 8.4, height: 4.6 },
  { kerbX: -82, kerbZ: -93, lotNormal: [-1, 0, 0], wallColor: 0x6b4423, roofColor: 0x2d6a4f, width: 10.2, depth: 8.4, height: 4.9 },

  // --- West Ave Main Outer Flank (kerb x = -82, 6 Alpine timber chalets) ---
  { kerbX: -82, kerbZ: -57, lotNormal: [-1, 0, 0], wallColor: 0x4e3629, roofColor: 0x3d405b, width: 10.0, depth: 8.4, height: 4.8 },
  { kerbX: -82, kerbZ: -38, lotNormal: [-1, 0, 0], wallColor: 0x7c5130, roofColor: 0x7f1d1d, width: 9.8, depth: 8.4, height: 4.7 },
  { kerbX: -82, kerbZ: -19, lotNormal: [-1, 0, 0], wallColor: 0x5c3d2e, roofColor: 0x1b4332, width: 10.0, depth: 8.4, height: 4.6 },
  { kerbX: -82, kerbZ: 19, lotNormal: [-1, 0, 0], wallColor: 0x8c5e3c, roofColor: 0x9b2226, width: 10.2, depth: 8.4, height: 4.8 },
  { kerbX: -82, kerbZ: 38, lotNormal: [-1, 0, 0], wallColor: 0x6b4423, roofColor: 0x2f3e46, width: 9.8, depth: 8.4, height: 4.7 },
  { kerbX: -82, kerbZ: 57, lotNormal: [-1, 0, 0], wallColor: 0x4e3629, roofColor: 0x2d6a4f, width: 10.0, depth: 8.4, height: 4.9 },

  // --- South-Central Outer Flank (clear of Police Station & Tip Depot!) ---
  { kerbX: -15, kerbZ: 82, lotNormal: [0, 0, 1], wallColor: 0x7c5130, roofColor: 0x9b2226, width: 10.0, depth: 8.4, height: 4.8 },
];

// 22 Military Barracks / Officer Quarters Plots for Sector 51 Secret Base (v0.6.0 2-Zone Layout):
// - ALL 22 barracks sit cleanly in the SOUTH OUTER TOWN (z in [-28, +68], x in [-120, +120], south of securityFenceZ = -40!)
// - Military olive-drab / desert-tan / gunmetal-slate barracks colors
// - Zero overlaps with PX & Fuel Depot, Military Brig, Classified Disposal Pit, Motor Pool, or Security Fence!
const AREA51_HOUSE_SPECS: HouseSpec[] = [
  // --- East Outer Ring along East Ave (kerb x = +82, driving -Z, house x = 97.4) ---
  { kerbX: 82, kerbZ: 61.5, lotNormal: [1, 0, 0], wallColor: 0x6b705c, roofColor: 0x3b4248, width: 10.2, depth: 8.6, height: 4.6 },
  { kerbX: 82, kerbZ: 45.5, lotNormal: [1, 0, 0], wallColor: 0x8c8266, roofColor: 0x464e44, width: 10.2, depth: 8.6, height: 4.7 },
  { kerbX: 82, kerbZ: 29.5, lotNormal: [1, 0, 0], wallColor: 0x5e686d, roofColor: 0x343a40, width: 10.0, depth: 8.4, height: 4.6 },
  { kerbX: 82, kerbZ: 13.5, lotNormal: [1, 0, 0], wallColor: 0x9c8f73, roofColor: 0x545952, width: 10.0, depth: 8.4, height: 4.5 },

  // --- North of Barracks Blvd / Mid St (kerb z = -6, driving -X, house z = -21.4; 14.4m clear south of z = -40 Security Fence!) ---
  { kerbX: 56, kerbZ: -6, lotNormal: [0, 0, -1], wallColor: 0x556052, roofColor: 0x3b4248, width: 10.0, depth: 8.4, height: 4.7 },
  { kerbX: 38, kerbZ: -6, lotNormal: [0, 0, -1], wallColor: 0x6b705c, roofColor: 0x464e44, width: 10.0, depth: 8.4, height: 4.6 },
  { kerbX: 20, kerbZ: -6, lotNormal: [0, 0, -1], wallColor: 0x8c8266, roofColor: 0x343a40, width: 10.0, depth: 8.4, height: 4.6 },
  { kerbX: -20, kerbZ: -6, lotNormal: [0, 0, -1], wallColor: 0x5e686d, roofColor: 0x464e44, width: 10.0, depth: 8.4, height: 4.7 },
  { kerbX: -38, kerbZ: -6, lotNormal: [0, 0, -1], wallColor: 0x556052, roofColor: 0x545952, width: 10.0, depth: 8.4, height: 4.5 },
  { kerbX: -56, kerbZ: -6, lotNormal: [0, 0, -1], wallColor: 0x9c8f73, roofColor: 0x3b4248, width: 10.0, depth: 8.4, height: 4.6 },

  // --- West Outer Ring along West Ave (kerb x = -82, driving +Z, house x = -97.4) ---
  { kerbX: -82, kerbZ: 13.5, lotNormal: [-1, 0, 0], wallColor: 0x6b705c, roofColor: 0x343a40, width: 10.0, depth: 8.4, height: 4.7 },
  { kerbX: -82, kerbZ: 29.5, lotNormal: [-1, 0, 0], wallColor: 0x8c8266, roofColor: 0x464e44, width: 10.0, depth: 8.4, height: 4.6 },
  { kerbX: -82, kerbZ: 45.5, lotNormal: [-1, 0, 0], wallColor: 0x5e686d, roofColor: 0x3b4248, width: 10.0, depth: 8.5, height: 4.8 },
  { kerbX: -82, kerbZ: 61.5, lotNormal: [-1, 0, 0], wallColor: 0x556052, roofColor: 0x464e44, width: 9.8, depth: 8.4, height: 4.6 },

  // --- SE Inner Military Quarters Block: East Side (kerb x = +70, driving +Z, house x = 54.6) ---
  { kerbX: 70, kerbZ: 14, lotNormal: [-1, 0, 0], wallColor: 0x9c8f73, roofColor: 0x545952, width: 9.8, depth: 8.2, height: 4.5 },
  { kerbX: 70, kerbZ: 30, lotNormal: [-1, 0, 0], wallColor: 0x6b705c, roofColor: 0x343a40, width: 9.8, depth: 8.2, height: 4.7 },
  { kerbX: 70, kerbZ: 46, lotNormal: [-1, 0, 0], wallColor: 0x8c8266, roofColor: 0x3b4248, width: 9.8, depth: 8.2, height: 4.6 },
  { kerbX: 70, kerbZ: 61.5, lotNormal: [-1, 0, 0], wallColor: 0x5e686d, roofColor: 0x464e44, width: 9.8, depth: 8.2, height: 4.5 },

  // --- SE Inner Military Quarters Block: West Side (kerb x = +6, driving -Z, house x = 21.4) ---
  { kerbX: 6, kerbZ: 61.5, lotNormal: [1, 0, 0], wallColor: 0x556052, roofColor: 0x3b4248, width: 9.8, depth: 8.2, height: 4.6 },
  { kerbX: 6, kerbZ: 46, lotNormal: [1, 0, 0], wallColor: 0x9c8f73, roofColor: 0x464e44, width: 9.8, depth: 8.2, height: 4.7 },
  { kerbX: 6, kerbZ: 30, lotNormal: [1, 0, 0], wallColor: 0x6b705c, roofColor: 0x545952, width: 9.8, depth: 8.2, height: 4.5 },
  { kerbX: 6, kerbZ: 14, lotNormal: [1, 0, 0], wallColor: 0x8c8266, roofColor: 0x343a40, width: 9.8, depth: 8.2, height: 4.8 },
];

function flatMat(
  color: number,
  roughness = 0.85,
  metalness = 0.05,
  extra?: Partial<THREE.MeshStandardMaterialParameters>
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness,
    flatShading: true,
    ...extra,
  });
}

function mergeStaticEmissiveChildren(
  rootGroup: THREE.Object3D,
  options: {
    castShadow?: boolean;
    receiveShadow?: boolean;
    freezeMatrix?: boolean;
    skip?: (obj: THREE.Object3D) => boolean;
  } = {}
): void {
  rootGroup.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();
  const toMerge: THREE.Mesh[] = [];

  const visit = (obj: THREE.Object3D): void => {
    if (obj !== rootGroup && options.skip && options.skip(obj)) return;
    if (obj instanceof THREE.Mesh && obj !== rootGroup && !Array.isArray(obj.material)) {
      const mat = obj.material;
      if (
        mat instanceof THREE.MeshStandardMaterial &&
        !mat.map &&
        !mat.normalMap &&
        !mat.alphaMap &&
        !mat.transparent &&
        mat.opacity >= 0.99 &&
        mat.side === THREE.FrontSide &&
        mat.emissiveIntensity > 0.02 &&
        mat.emissive.getHex() !== 0x000000
      ) {
        toMerge.push(obj);
        return;
      }
    }
    for (let i = 0; i < obj.children.length; i++) {
      visit(obj.children[i]);
    }
  };
  visit(rootGroup);

  if (toMerge.length <= 1) return;

  const grouped = new Map<string, THREE.Mesh[]>();
  for (let i = 0; i < toMerge.length; i++) {
    const mesh = toMerge[i];
    const mat = mesh.material as THREE.MeshStandardMaterial;
    const key = `${mat.color.getHex()}_${mat.emissive.getHex()}_${Math.round(mat.emissiveIntensity * 20)}_${Math.round(mat.roughness * 4)}_${Math.round(mat.metalness * 4)}`;
    let list = grouped.get(key);
    if (!list) {
      list = [];
      grouped.set(key, list);
    }
    list.push(mesh);
  }

  const relMat = new THREE.Matrix4();
  const normalMat = new THREE.Matrix3();
  const vPos = new THREE.Vector3();
  const vNorm = new THREE.Vector3();

  for (const list of grouped.values()) {
    if (list.length <= 1) continue;
    const sampleMat = list[0].material as THREE.MeshStandardMaterial;
    const positions: number[] = [];
    const normals: number[] = [];

    for (let i = 0; i < list.length; i++) {
      const mesh = list[i];
      const srcGeo = mesh.geometry;
      const posAttr = srcGeo.getAttribute('position');
      if (!posAttr || posAttr.count === 0) continue;

      relMat.multiplyMatrices(rootInv, mesh.matrixWorld);
      normalMat.getNormalMatrix(relMat);

      const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo;
      const gPos = geo.getAttribute('position');
      let gNorm = geo.getAttribute('normal');
      if (!gNorm) {
        geo.computeVertexNormals();
        gNorm = geo.getAttribute('normal');
      }

      for (let v = 0; v < gPos.count; v++) {
        vPos.fromBufferAttribute(gPos, v).applyMatrix4(relMat);
        positions.push(vPos.x, vPos.y, vPos.z);
        vNorm.fromBufferAttribute(gNorm, v).applyMatrix3(normalMat).normalize();
        normals.push(vNorm.x, vNorm.y, vNorm.z);
      }

      if (geo !== srcGeo) geo.dispose();
      if (mesh.parent) mesh.parent.remove(mesh);
      mesh.geometry.dispose();
    }

    if (positions.length === 0) continue;
    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    mergedGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    mergedGeo.computeBoundingSphere();
    const mergedMesh = new THREE.Mesh(mergedGeo, sampleMat);
    mergedMesh.castShadow = options.castShadow ?? false;
    mergedMesh.receiveShadow = options.receiveShadow ?? false;
    if (options.freezeMatrix) {
      mergedMesh.updateMatrix();
      mergedMesh.matrixAutoUpdate = false;
    }
    rootGroup.add(mergedMesh);
  }
}

function addStaticBox(
  world: CANNON.World,
  x: number,
  y: number,
  z: number,
  hx: number,
  hy: number,
  hz: number,
  yaw = 0
): CANNON.Body {
  const body = new CANNON.Body({
    mass: 0,
    shape: new CANNON.Box(new CANNON.Vec3(hx, hy, hz)),
    position: new CANNON.Vec3(x, y, z),
    collisionFilterGroup: COLLISION_GROUPS.STATIC,
    collisionFilterMask: -1,
  });
  if (yaw !== 0) {
    body.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), yaw);
  }
  world.addBody(body);
  return body;
}

function drawFittedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  maxFontPx: number,
  minFontPx = 14,
  fontWeight = '900'
): void {
  const family = 'system-ui, -apple-system, sans-serif';
  let fontSize = maxFontPx;
  ctx.font = `${fontWeight} ${fontSize}px ${family}`;
  let measured = ctx.measureText(text).width;
  if (measured > maxWidth && measured > 0) {
    fontSize = Math.max(minFontPx, Math.floor((fontSize * maxWidth) / measured));
    ctx.font = `${fontWeight} ${fontSize}px ${family}`;
    measured = ctx.measureText(text).width;
    while (measured > maxWidth && fontSize > minFontPx) {
      fontSize -= 1;
      ctx.font = `${fontWeight} ${fontSize}px ${family}`;
      measured = ctx.measureText(text).width;
    }
  }
  ctx.fillText(text, x, y, maxWidth);
}

let cachedDesertHardpanCanvas: HTMLCanvasElement | null | undefined;
const cachedDesertHardpanTextures = new Map<string, THREE.CanvasTexture>();

function getDesertHardpanTexture(repeatX = 1, repeatY = 1): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  if (cachedDesertHardpanCanvas === undefined) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Deterministic Mulberry32 PRNG for crisp cracked Nevada red-sand / ochre hardpan
      let s = 51510051;
      const rand = () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };

      ctx.fillStyle = '#c88754';
      ctx.fillRect(0, 0, size, size);

      // Sun-baked ochre / terracotta dust patches
      for (let i = 0; i < 65; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const r = 14 + rand() * 30;
        ctx.fillStyle =
          rand() > 0.5 ? 'rgba(222, 165, 112, 0.28)' : 'rgba(158, 92, 52, 0.24)';
        for (const ox of [0, -size, size]) {
          for (const oy of [0, -size, size]) {
            if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
            ctx.beginPath();
            ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Wind-blown horizontal sand ripples & alkali dust streaks
      for (let i = 0; i < 90; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const len = 24 + rand() * 52;
        ctx.fillStyle =
          rand() > 0.45 ? 'rgba(235, 192, 140, 0.2)' : 'rgba(135, 76, 44, 0.16)';
        ctx.fillRect(x, y, len, 1.5);
        if (x + len > size) ctx.fillRect(x - size, y, len, 1.5);
      }

      // Polygonal baked-clay desert hardpan cracks
      ctx.strokeStyle = 'rgba(104, 58, 34, 0.42)';
      ctx.lineWidth = 1.4;
      const cellCols = 4;
      const cellStep = size / cellCols;
      const pts: Array<[number, number]> = [];
      for (let cy = 0; cy < cellCols; cy++) {
        for (let cx = 0; cx < cellCols; cx++) {
          pts.push([
            cx * cellStep + (0.2 + rand() * 0.6) * cellStep,
            cy * cellStep + (0.2 + rand() * 0.6) * cellStep,
          ]);
        }
      }
      for (let cy = 0; cy < cellCols; cy++) {
        for (let cx = 0; cx < cellCols; cx++) {
          const [x0, y0] = pts[cy * cellCols + cx];
          const [xr, yr] = pts[cy * cellCols + ((cx + 1) % cellCols)];
          const [xd, yd] = pts[((cy + 1) % cellCols) * cellCols + cx];
          const txr = cx === cellCols - 1 ? xr + size : xr;
          const tyd = cy === cellCols - 1 ? yd + size : yd;

          const drawCrack = (ax: number, ay: number, bx: number, by: number) => {
            const mx = (ax + bx) * 0.5 + (rand() - 0.5) * 9;
            const my = (ay + by) * 0.5 + (rand() - 0.5) * 9;
            for (const ox of [0, -size]) {
              for (const oy of [0, -size]) {
                ctx.beginPath();
                ctx.moveTo(ax + ox, ay + oy);
                ctx.lineTo(mx + ox, my + oy);
                ctx.lineTo(bx + ox, by + oy);
                ctx.stroke();
              }
            }
          };
          drawCrack(x0, y0, txr, yr);
          drawCrack(x0, y0, xd, tyd);
        }
      }

      // Fine red grit & quartz desert sand pebbles
      for (let i = 0; i < 1400; i++) {
        const bright = rand() > 0.5;
        ctx.fillStyle = bright ? 'rgba(244, 210, 168, 0.25)' : 'rgba(116, 64, 38, 0.24)';
        const sPx = 1 + rand() * 1.6;
        ctx.fillRect(rand() * size, rand() * size, sPx, sPx);
      }
      cachedDesertHardpanCanvas = canvas;
    } else {
      cachedDesertHardpanCanvas = null;
    }
  }

  if (!cachedDesertHardpanCanvas) return null;
  const key = `${repeatX.toFixed(2)}_${repeatY.toFixed(2)}`;
  const existing = cachedDesertHardpanTextures.get(key);
  if (existing) return existing;

  const tex = new THREE.CanvasTexture(cachedDesertHardpanCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  cachedDesertHardpanTextures.set(key, tex);
  return tex;
}

function createArea51SignTexture(
  line1: string,
  line2: string | null,
  bg = '#1b1f22',
  accent = '#facc15',
  fg = '#facc15',
  width = 1024,
  height = 176
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Bold black-and-accent diagonal hazard stripes along top & bottom borders
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, width, 20);
    ctx.fillRect(0, height - 20, width, 20);
    ctx.fillStyle = '#141618';
    for (let x = -40; x < width + 60; x += 44) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 22, 0);
      ctx.lineTo(x + 8, 20);
      ctx.lineTo(x - 14, 20);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(x, height - 20);
      ctx.lineTo(x + 22, height - 20);
      ctx.lineTo(x + 8, height);
      ctx.lineTo(x - 14, height);
      ctx.closePath();
      ctx.fill();
    }

    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.strokeRect(10, 24, width - 20, height - 48);

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const maxW = Math.max(120, width - 84);
    if (line2) {
      drawFittedText(ctx, line1, width / 2, height * 0.4, maxW, 46, 18, '900');
      ctx.fillStyle = '#e5e7eb';
      drawFittedText(ctx, line2, width / 2, height * 0.72, maxW, 26, 14, '800');
    } else {
      drawFittedText(ctx, line1, width / 2, height / 2 + 2, maxW, 52, 20, '900');
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRunwayStencilTexture(
  text: string,
  color = '#facc15',
  width = 512,
  height = 160
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(20, 24, 28, 0.25)';
    ctx.fillRect(10, 14, width - 20, height - 28);
    ctx.strokeStyle = color;
    ctx.lineWidth = 6;
    ctx.strokeRect(12, 16, width - 24, height - 32);

    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawFittedText(ctx, text, width / 2, height / 2 + 2, width - 64, 58, 20, '900');
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTipZoneSignTexture(isArea51 = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 144;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = isArea51 ? '#eab308' : '#f9c74f';
    ctx.fillRect(0, 0, 768, 144);

    // Black diagonal hazard border stripes top & bottom
    ctx.fillStyle = '#1b1d21';
    for (let x = -40; x < 820; x += 44) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + 22, 0);
      ctx.lineTo(x + 8, 20);
      ctx.lineTo(x - 14, 20);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(x, 124);
      ctx.lineTo(x + 22, 124);
      ctx.lineTo(x + 8, 144);
      ctx.lineTo(x - 14, 144);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = '#14161a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawFittedText(
      ctx,
      isArea51 ? 'CLASSIFIED DISPOSAL PIT' : 'SUBURBAN TIP & RECYCLING',
      384,
      74,
      672,
      44,
      18,
      '900'
    );
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCouncilDepotSignTexture(isAlpine = false, isArea51 = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Deep council navy-blue / Alpine slate / Area 51 olive-charcoal header panel
    ctx.fillStyle = isArea51 ? '#262d26' : isAlpine ? '#1e293b' : '#123b6d';
    ctx.fillRect(0, 0, 1024, 160);

    // Top & bottom stripes
    ctx.fillStyle = isArea51 ? '#eab308' : isAlpine ? '#38bdf8' : '#1b7a52';
    ctx.fillRect(0, 0, 1024, 18);
    ctx.fillRect(0, 142, 1024, 18);

    // Crisp gold-amber inner accent border
    ctx.strokeStyle = isArea51 ? '#38ff8c' : isAlpine ? '#f8fafc' : '#facc15';
    ctx.lineWidth = 5;
    ctx.strokeRect(10, 22, 1004, 116);

    // Left & right wrench/gear council badges
    const drawBadge = (cx: number, cy: number) => {
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(cx, cy, 34, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isArea51 ? '#262d26' : '#123b6d';
      ctx.beginPath();
      ctx.arc(cx, cy, 24, 0, Math.PI * 2);
      ctx.fill();
      // Stylized wrench bar inside badge
      ctx.fillStyle = isArea51 ? '#38ff8c' : '#38bdf8';
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-Math.PI / 4);
      ctx.fillRect(-16, -5, 32, 10);
      ctx.beginPath();
      ctx.arc(-14, 0, 8, 0, Math.PI * 2);
      ctx.arc(14, 0, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    drawBadge(68, 80);
    drawBadge(956, 80);

    ctx.fillStyle = isArea51 ? '#fef08a' : '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawFittedText(
      ctx,
      isArea51
        ? 'AREA 51 MOTOR POOL — UPGRADES'
        : isAlpine
          ? 'ALPINE COUNCIL DEPOT — UPGRADES'
          : 'COUNCIL DEPOT — UPGRADES & REPAIRS',
      512,
      82,
      760,
      38,
      18,
      '900'
    );
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDepotStripeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#facc15';
    for (let i = -256; i < 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 30, 0);
      ctx.lineTo(i + 286, 256);
      ctx.lineTo(i + 256, 256);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHazardStripeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f9c74f';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#202226';
    for (let i = -256; i < 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 32, 0);
      ctx.lineTo(i + 288, 256);
      ctx.lineTo(i + 256, 256);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShopSignTexture(text: string, bg: string, fg: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 96);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 500, 84);
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawFittedText(ctx, text, 256, 50, 446, 42, 16, '900');
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createServoCounterBoardTexture(
  isBayside = false,
  isAlpine = false,
  isArea51 = false
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = isArea51
      ? '#1d241e'
      : isAlpine
        ? '#2b1b12'
        : isBayside
          ? '#0c4a6e'
          : '#0f172a';
    ctx.fillRect(0, 0, 512, 256);

    ctx.strokeStyle = isArea51 ? '#eab308' : isAlpine ? '#f8fafc' : '#22d3ee';
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 496, 240);

    ctx.strokeStyle = isArea51
      ? '#38ff8c'
      : isAlpine
        ? '#f59e0b'
        : isBayside
          ? '#ff7b6b'
          : '#facc15';
    ctx.lineWidth = 4;
    ctx.strokeRect(20, 20, 472, 216);

    ctx.fillStyle = isArea51
      ? '#38ff8c'
      : isAlpine
        ? '#bae6fd'
        : isBayside
          ? '#67e8f9'
          : '#22d3ee';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawFittedText(
      ctx,
      isArea51
        ? 'AREA 51 PX & FUEL DEPOT'
        : isAlpine
          ? 'SNOWY PEAK FUEL & HOT CHOC'
          : isBayside
            ? 'BAYSIDE SURF & FUEL'
            : 'SUBURB SERVO SPECIAL',
      256,
      58,
      420,
      24,
      14,
      '900'
    );

    ctx.fillStyle = isArea51
      ? '#fde047'
      : isAlpine
        ? '#fde68a'
        : isBayside
          ? '#ffd6c2'
          : '#fde047';
    drawFittedText(
      ctx,
      isArea51
        ? 'MRE PIE & REACTOR BREW'
        : isAlpine
          ? 'HOT CHOC & MEAT PIE'
          : 'PIE & ICED COFFEE',
      256,
      126,
      420,
      38,
      16,
      '900'
    );

    ctx.fillStyle = '#ffffff';
    drawFittedText(ctx, '$15', 256, 194, 420, 54, 24, '900');
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCoastalDirectionalSignTexture(
  text: string,
  accentHex = '#22d3ee'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0c4a6e';
    ctx.fillRect(0, 0, 512, 128);

    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 0, 512, 12);
    ctx.fillRect(0, 116, 512, 12);

    ctx.strokeStyle = '#faf8f2';
    ctx.lineWidth = 5;
    ctx.strokeRect(10, 18, 492, 92);

    ctx.fillStyle = '#faf8f2';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawFittedText(ctx, text, 256, 66, 434, 38, 16, '900');
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createFacilityBannerTexture(
  title: string,
  bg: string,
  fg: string,
  borderColor: string,
  accent: 'school' | 'hospital'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 160);

    // Top & bottom bold accent bars
    ctx.fillStyle = borderColor;
    ctx.fillRect(0, 0, 1024, 16);
    ctx.fillRect(0, 144, 1024, 16);

    // Left & right emblem badges
    const drawEmblem = (cx: number, cy: number) => {
      if (accent === 'hospital') {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(cx, cy, 40, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(cx - 26, cy - 9, 52, 18);
        ctx.fillRect(cx - 9, cy - 26, 18, 52);
      } else {
        // Golden school bell / star emblem
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(cx, cy, 38, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#1e3a8a';
        ctx.beginPath();
        ctx.arc(cx, cy - 4, 18, Math.PI, 0);
        ctx.lineTo(cx + 24, cy + 18);
        ctx.lineTo(cx - 24, cy + 18);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(cx, cy + 20, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    drawEmblem(72, 80);
    drawEmblem(952, 80);

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawFittedText(ctx, title, 512, 82, 744, 46, 20, '900');
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBayMarkingTexture(
  line1: string,
  line2: string,
  stripeColorA: string,
  stripeColorB: string,
  textColor: string,
  zigZag: boolean
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 768, 384);

    // Subtle dark asphalt tint for crisp text contrast
    ctx.fillStyle = 'rgba(28, 33, 42, 0.35)';
    ctx.fillRect(16, 16, 736, 352);

    if (zigZag) {
      // Bright school-zone yellow zig-zag markings along top & bottom edges
      ctx.strokeStyle = stripeColorA;
      ctx.lineWidth = 14;
      ctx.lineJoin = 'miter';
      for (const baseY of [36, 348]) {
        ctx.beginPath();
        for (let x = 24; x <= 744; x += 48) {
          const y = baseY + ((x / 48) % 2 === 0 ? -12 : 12);
          if (x === 24) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    } else {
      // Bold red & white emergency chevron border strips top & bottom
      for (const topY of [18, 332]) {
        ctx.fillStyle = stripeColorB;
        ctx.fillRect(20, topY, 728, 34);
        ctx.fillStyle = stripeColorA;
        for (let x = 0; x < 768; x += 56) {
          ctx.beginPath();
          ctx.moveTo(x, topY);
          ctx.lineTo(x + 28, topY);
          ctx.lineTo(x + 12, topY + 34);
          ctx.lineTo(x - 16, topY + 34);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    ctx.fillStyle = textColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawFittedText(ctx, line1, 384, 152, 680, 44, 18, '900');
    drawFittedText(ctx, line2, 384, 224, 680, 32, 14, '800');
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRedWhiteChevronTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#ef4444';
    for (let i = -256; i < 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 32, 0);
      ctx.lineTo(i + 288, 256);
      ctx.lineTo(i + 256, 256);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createPoliceSignTexture(
  isBayside = false,
  isAlpine = false,
  isArea51 = false
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 176;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = isArea51
      ? '#232824'
      : isAlpine
        ? '#7f1d1d'
        : isBayside
          ? '#075985'
          : '#172554';
    ctx.fillRect(0, 0, 1024, 176);

    // Crisp white & ocean/royal/alpine/military top/bottom trim bars
    ctx.fillStyle = isArea51
      ? '#eab308'
      : isAlpine
        ? '#dc2626'
        : isBayside
          ? '#0ea5e9'
          : '#2563eb';
    ctx.fillRect(0, 0, 1024, 18);
    ctx.fillRect(0, 158, 1024, 18);
    ctx.fillStyle = isArea51 ? '#181a1c' : '#ffffff';
    ctx.fillRect(0, 18, 1024, 6);
    ctx.fillRect(0, 152, 1024, 6);

    // Flanking police shield/star badges
    const drawBadge = (cx: number, cy: number) => {
      ctx.fillStyle = isArea51
        ? '#4d5d47'
        : isAlpine
          ? '#ef4444'
          : isBayside
            ? '#22d3ee'
            : '#3b82f6';
      ctx.beginPath();
      ctx.arc(cx, cy, 40, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isArea51 ? '#eab308' : '#ffffff';
      ctx.lineWidth = 4;
      ctx.stroke();

      if (isAlpine) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(cx - 22, cy - 8, 44, 16);
        ctx.fillRect(cx - 8, cy - 22, 16, 44);
      } else {
        // Golden 5-point star
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const r = i % 2 === 0 ? 24 : 10;
          const a = -Math.PI / 2 + (i * Math.PI) / 5;
          const px = cx + Math.cos(a) * r;
          const py = cy + Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();
      }
    };
    drawBadge(76, 88);
    drawBadge(948, 88);

    ctx.fillStyle = isArea51 ? '#fef08a' : '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    drawFittedText(
      ctx,
      isArea51
        ? 'AREA 51 MILITARY BRIG'
        : isAlpine
          ? 'ALPINE SKI PATROL HQ'
          : isBayside
            ? 'BAYSIDE BEACH PATROL'
            : 'SUBURB POLICE STATION',
      512,
      90,
      736,
      50,
      20,
      '900'
    );
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createAlpineSignTexture(
  line1: string,
  line2: string | null,
  bg: string,
  border: string,
  fg: string,
  width = 1024,
  height = 176
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = border;
    ctx.fillRect(0, 0, width, 16);
    ctx.fillRect(0, height - 16, width, 16);

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 5;
    ctx.strokeRect(10, 20, width - 20, height - 40);

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const maxW = Math.max(120, width - 76);
    if (line2) {
      drawFittedText(ctx, line1, width / 2, height * 0.39, maxW, 44, 18, '900');
      ctx.fillStyle = '#fde68a';
      drawFittedText(ctx, line2, width / 2, height * 0.72, maxW, 28, 14, '800');
    } else {
      drawFittedText(ctx, line1, width / 2, height / 2 + 2, maxW, 42, 18, '900');
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBlueWhiteChevronTexture(isBayside = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = isBayside ? '#0284c7' : '#2563eb';
    for (let i = -256; i < 512; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 32, 0);
      ctx.lineTo(i + 288, 256);
      ctx.lineTo(i + 256, 256);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Dedicated 2-Zone Sector 51 Secret Base Road & Runway Network (v0.6.0):
 * - SOUTH OUTER TOWN (z > -40): Military housing town streets around PX, Barracks, Brig, Tip & Motor Pool
 * - CENTRAL CHECKPOINT SPINE (x = 0): Crosses the fortified z = -40 Security Wall through the single Checkpoint Gate
 * - CLASSIFIED NORTH BASE (z < -40): Vast military runway loop (z = -64 .. -210, x = -156 .. +156) feeding all 4
 *   Drive-Through Aircraft Hangars, Stargates A/B, Launch Pad, Containment Bio-Lab, and experimental test pads!
 */
function createArea51RoadGrid(
  staticGroundGroup: THREE.Group
): {
  roadNodes: RoadNode[];
  roadSegments: RoadSegment[];
} {
  const roadGroup = new THREE.Group();
  const kerbMat = flatMat(0x5c6166, 0.88);
  const dashMat = flatMat(0xfacc15, 0.78);
  const runwayWhiteMat = flatMat(0xf4f6f8, 0.82);

  const makeAsphaltMat = (repeatLen: number, width = ROAD_WIDTH): THREE.MeshStandardMaterial => {
    const tex = getAsphaltTexture(1, Math.max(1, repeatLen / width));
    return new THREE.MeshStandardMaterial({
      color: 0xaeb4ba,
      map: tex,
      emissive: 0x1e2226,
      emissiveIntensity: 0.24,
      roughness: 0.92,
      metalness: 0.04,
    });
  };

  // Helper to lay down a clean concrete/asphalt road strip (either N-S or E-W)
  const addNSRoad = (x: number, zMin: number, zMax: number, width = ROAD_WIDTH, y = 0.002) => {
    const len = zMax - zMin;
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(width, len),
      makeAsphaltMat(len, width)
    );
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(x, y, (zMin + zMax) / 2);
    strip.receiveShadow = true;
    strip.userData.noMerge = true;
    roadGroup.add(strip);
  };

  const addEWRoad = (z: number, xMin: number, xMax: number, width = ROAD_WIDTH, y = 0.003) => {
    const len = xMax - xMin;
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(width, len),
      makeAsphaltMat(len, width)
    );
    strip.rotation.order = 'YXZ';
    strip.rotation.x = -Math.PI / 2;
    strip.rotation.y = Math.PI / 2;
    strip.position.set((xMin + xMax) / 2, y, z);
    strip.receiveShadow = true;
    strip.userData.noMerge = true;
    roadGroup.add(strip);
  };

  // --- 1. SOUTH OUTER TOWN ROADS (z in [0, +76], x in [-76, +76]) ---
  addNSRoad(-76, -6, 82, ROAD_WIDTH, 0.002); // West Ave (South Town)
  addNSRoad(76, -6, 82, ROAD_WIDTH, 0.002); // East Ave (South Town)
  addNSRoad(0, -145, 82, ROAD_WIDTH, 0.004); // Central Checkpoint Spine (South St -> Checkpoint -> Main Runway!)
  addEWRoad(76, -82, 82, ROAD_WIDTH, 0.003); // South St
  addEWRoad(0, -82, 82, ROAD_WIDTH, 0.003); // Barracks Blvd (Mid St)

  // --- 2. CLASSIFIED NORTH BASE ROADS & RUNWAY LOOP (z in [-210, -64], x in [-156, +156]) ---
  // Wide 14m Main Classified Runway along z = -138 connecting Stargate A (-140) to Stargate B (+140)!
  addEWRoad(-138, -144, 144, 14, 0.006);
  // South Base Security Patrol Rd (z = -64, x = -162 .. +162)
  addEWRoad(-64, -162, 162, ROAD_WIDTH, 0.003);
  // Hangar Row Ave (z = -96, drives straight through Hangar 18 & Hangar 51 + discreet stub to Smuggle Drop!)
  addEWRoad(-96, -126, 114, ROAD_WIDTH, 0.003);
  // North Perimeter Runway Loop (z = -210, x = -162 .. +162)
  addEWRoad(-210, -162, 162, ROAD_WIDTH, 0.003);

  // North Base N-S Avenues & Hangar Runways
  addNSRoad(-156, -216, -58, ROAD_WIDTH, 0.002); // West Perimeter Patrol Rd
  addNSRoad(-108, -145, -58, ROAD_WIDTH, 0.002); // West Hangar Connector
  addNSRoad(-75, -216, -131, ROAD_WIDTH, 0.005); // Hangar 23 Runway
  addNSRoad(75, -216, -131, ROAD_WIDTH, 0.005); // Hangar 09 Runway
  addNSRoad(108, -145, -58, ROAD_WIDTH, 0.002); // East Hangar Connector
  addNSRoad(156, -216, -58, ROAD_WIDTH, 0.002); // East Perimeter Patrol Rd

  // --- 3. SOUTH OUTER TOWN KERBS (keeps SW PX Plaza, SE Barracks, Brig, Tip & Motor Pool crisp!) ---
  const kerbW = 1.4;
  for (const [bx, bz] of [
    [-38, 38],
    [38, 38],
  ] as [number, number][]) {
    const topStrip = new THREE.Mesh(new THREE.BoxGeometry(64, 0.05, kerbW), kerbMat);
    topStrip.position.set(bx, 0.025, bz - 32 + kerbW / 2);
    topStrip.receiveShadow = true;
    roadGroup.add(topStrip);

    const botStrip = new THREE.Mesh(new THREE.BoxGeometry(64, 0.05, kerbW), kerbMat);
    botStrip.position.set(bx, 0.025, bz + 32 - kerbW / 2);
    botStrip.receiveShadow = true;
    roadGroup.add(botStrip);

    const leftStrip = new THREE.Mesh(new THREE.BoxGeometry(kerbW, 0.05, 64 - kerbW * 2), kerbMat);
    leftStrip.position.set(bx - 32 + kerbW / 2, 0.025, bz);
    leftStrip.receiveShadow = true;
    roadGroup.add(leftStrip);

    const rightStrip = new THREE.Mesh(new THREE.BoxGeometry(kerbW, 0.05, 64 - kerbW * 2), kerbMat);
    rightStrip.position.set(bx + 32 - kerbW / 2, 0.025, bz);
    rightStrip.receiveShadow = true;
    roadGroup.add(rightStrip);
  }

  // North kerb of Barracks Blvd (z = -6), cleanly split around Central Ave (x = -6..+6)
  for (const [x1, x2] of [
    [-83.4, -6],
    [6, 83.4],
  ] as [number, number][]) {
    const len = x2 - x1;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(len, 0.05, kerbW), kerbMat);
    strip.position.set((x1 + x2) / 2, 0.025, -6 - kerbW / 2);
    strip.receiveShadow = true;
    roadGroup.add(strip);
  }

  // West & East outer kerbs of South Town (z = -6..+82)
  for (const sx of [-82 - kerbW / 2, 82 + kerbW / 2]) {
    const strip = new THREE.Mesh(new THREE.BoxGeometry(kerbW, 0.05, 88), kerbMat);
    strip.position.set(sx, 0.025, 38);
    strip.receiveShadow = true;
    roadGroup.add(strip);
  }

  // South outer kerb cleanly split around Military Brig (-48..-28), Disposal Pit (28..48) & Motor Pool (52..68)
  for (const [x1, x2] of [
    [-83.4, -48],
    [-28, 28],
    [48, 52],
    [68, 83.4],
  ] as [number, number][]) {
    const len = x2 - x1;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(len, 0.05, kerbW), kerbMat);
    strip.position.set((x1 + x2) / 2, 0.025, 82 + kerbW / 2);
    strip.receiveShadow = true;
    roadGroup.add(strip);
  }

  // --- 4. DASHED YELLOW CENTERLINES & RUNWAY THRESHOLD MARKINGS ---
  const dashGeoNS = new THREE.BoxGeometry(0.28, 0.015, 2.8);
  const dashGeoEW = new THREE.BoxGeometry(2.8, 0.015, 0.28);
  const addNSDashes = (x: number, z1: number, z2: number, step = 6.2) => {
    for (let z = z1; z <= z2; z += step) {
      const d = new THREE.Mesh(dashGeoNS, dashMat);
      d.position.set(x, 0.012, z);
      roadGroup.add(d);
    }
  };
  const addEWDashes = (z: number, x1: number, x2: number, step = 6.2) => {
    for (let x = x1; x <= x2; x += step) {
      const d = new THREE.Mesh(dashGeoEW, dashMat);
      d.position.set(x, 0.012, z);
      roadGroup.add(d);
    }
  };

  // South Town dashes
  addNSDashes(-76, 10, 66);
  addNSDashes(0, 10, 66);
  addNSDashes(76, 10, 66);
  addEWDashes(76, -66, -10);
  addEWDashes(76, 10, 66);
  addEWDashes(0, -66, -10);
  addEWDashes(0, 10, 66);

  // Central Spine dashes through Checkpoint into North Base
  addNSDashes(0, -54, -10);
  addNSDashes(0, -86, -74);
  addNSDashes(0, -128, -106);

  // North Base Patrol & Hangar Avenue dashes
  addEWDashes(-64, -146, -118);
  addEWDashes(-64, -98, -10);
  addEWDashes(-64, 10, 98);
  addEWDashes(-64, 118, 146);
  addEWDashes(-96, -98, -10);
  addEWDashes(-96, 10, 98);
  addEWDashes(-210, -146, -85);
  addEWDashes(-210, -65, 65);
  addEWDashes(-210, 85, 146);
  addNSDashes(-156, -200, -74);
  addNSDashes(156, -200, -74);
  addNSDashes(-108, -128, -106);
  addNSDashes(-108, -86, -74);
  addNSDashes(108, -128, -106);
  addNSDashes(108, -86, -74);
  addNSDashes(-75, -200, -148);
  addNSDashes(75, -200, -148);

  // Main Classified Runway (z = -138): bright white runway centerline + piano-key threshold bars!
  const runwayDashGeo = new THREE.BoxGeometry(4.8, 0.016, 0.48);
  for (let x = -118; x <= 118; x += 9.5) {
    if (Math.abs(x) < 10 || Math.abs(x + 75) < 9 || Math.abs(x - 75) < 9 || Math.abs(x + 108) < 9 || Math.abs(x - 108) < 9) {
      continue;
    }
    const rd = new THREE.Mesh(runwayDashGeo, runwayWhiteMat);
    rd.position.set(x, 0.014, -138);
    roadGroup.add(rd);
  }
  const pianoKeyGeo = new THREE.BoxGeometry(3.8, 0.016, 0.65);
  for (const tx of [-126, 126]) {
    for (let kz = -5.2; kz <= 5.21; kz += 1.3) {
      const pk = new THREE.Mesh(pianoKeyGeo, runwayWhiteMat);
      pk.position.set(tx, 0.014, -138 + kz);
      roadGroup.add(pk);
    }
  }

  // --- 5. HAZARD STRIPING & STENCILED RUNWAY MARKINGS ---
  const hazardTex = createHazardStripeTexture();
  const hazardStripMat = new THREE.MeshStandardMaterial({
    map: hazardTex,
    roughness: 0.78,
    flatShading: true,
  });
  const hazardBars: Array<{ x: number; z: number; rotY: number; w?: number }> = [
    { x: 0, z: -33.5, rotY: 0 }, // Checkpoint South approach
    { x: 0, z: -46.5, rotY: 0 }, // Checkpoint North exit
    { x: -56, z: -96, rotY: Math.PI / 2 }, // Hangar 18 approach
    { x: 56, z: -96, rotY: Math.PI / 2 }, // Hangar 51 approach
    { x: -75, z: -146, rotY: 0 }, // Hangar 23 approach
    { x: 75, z: -146, rotY: 0 }, // Hangar 09 approach
    { x: 0, z: -128, rotY: 0 }, // Main Runway Central approach
  ];
  for (const hb of hazardBars) {
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(hb.w ?? 11.4, 1.2), hazardStripMat);
    bar.rotation.order = 'YXZ';
    bar.rotation.x = -Math.PI / 2;
    bar.rotation.y = hb.rotY;
    bar.position.set(hb.x, 0.016, hb.z);
    bar.receiveShadow = true;
    bar.userData.noMerge = true;
    roadGroup.add(bar);
  }

  const stencilSpecs: Array<{ x: number; z: number; rotY: number; text: string; color: string }> = [
    { x: 0, z: 38, rotY: 0, text: 'SECTOR 51', color: '#facc15' },
    { x: 0, z: -22, rotY: 0, text: 'CHECKPOINT AHEAD', color: '#facc15' },
    { x: 0, z: -80, rotY: 0, text: 'RESTRICTED BASE', color: '#fde047' },
    { x: -34, z: -96, rotY: 0, text: 'HANGAR 18', color: '#fde047' },
    { x: 34, z: -96, rotY: 0, text: 'HANGAR 51', color: '#fde047' },
    { x: -38, z: -138, rotY: 0, text: 'RUNWAY 51-W', color: '#ffffff' },
    { x: 38, z: -138, rotY: 0, text: 'RUNWAY 51-E', color: '#ffffff' },
    { x: 0, z: -210, rotY: 0, text: 'NORTH PERIMETER', color: '#facc15' },
  ];
  const stencilMats = new Map<string, THREE.MeshStandardMaterial>();
  for (const st of stencilSpecs) {
    const key = `${st.text}_${st.color}`;
    let mat = stencilMats.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        map: createRunwayStencilTexture(st.text, st.color),
        transparent: true,
        roughness: 0.85,
        depthWrite: false,
      });
      stencilMats.set(key, mat);
    }
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(10.6, 3.2), mat);
    plate.rotation.order = 'YXZ';
    plate.rotation.x = -Math.PI / 2;
    plate.rotation.y = st.rotY;
    plate.position.set(st.x, 0.019, st.z);
    plate.receiveShadow = true;
    plate.userData.noMerge = true;
    roadGroup.add(plate);
  }

  staticGroundGroup.add(roadGroup);

  // --- 6. COMPLETE 23-NODE BIDIRECTIONAL ROAD GRAPH (SOUTH TOWN + CLASSIFIED NORTH BASE) ---
  const roadNodes: RoadNode[] = [
    // South Outer Town (0..5)
    { id: 0, x: -76, z: 76, neighbors: [1, 3] },
    { id: 1, x: 0, z: 76, neighbors: [0, 2, 4] },
    { id: 2, x: 76, z: 76, neighbors: [1, 5] },
    { id: 3, x: -76, z: 0, neighbors: [0, 4] },
    { id: 4, x: 0, z: 0, neighbors: [1, 3, 5, 8] }, // Connects North through Checkpoint (0, -40) -> 8
    { id: 5, x: 76, z: 0, neighbors: [2, 4] },
    // North Base South Patrol Rd z = -64 (6..10)
    { id: 6, x: -156, z: -64, neighbors: [7, 19] },
    { id: 7, x: -108, z: -64, neighbors: [6, 8, 11] },
    { id: 8, x: 0, z: -64, neighbors: [4, 7, 9, 12] },
    { id: 9, x: 108, z: -64, neighbors: [8, 10, 13] },
    { id: 10, x: 156, z: -64, neighbors: [9, 22] },
    // North Base Hangar Row Ave z = -96 (11..13)
    { id: 11, x: -108, z: -96, neighbors: [7, 12, 14] },
    { id: 12, x: 0, z: -96, neighbors: [8, 11, 13, 16] },
    { id: 13, x: 108, z: -96, neighbors: [9, 12, 18] },
    // North Base Main Classified Runway z = -138 (14..18)
    { id: 14, x: -108, z: -138, neighbors: [11, 15] },
    { id: 15, x: -75, z: -138, neighbors: [14, 16, 20] },
    { id: 16, x: 0, z: -138, neighbors: [12, 15, 17] },
    { id: 17, x: 75, z: -138, neighbors: [16, 18, 21] },
    { id: 18, x: 108, z: -138, neighbors: [13, 17] },
    // North Base North Perimeter Loop z = -210 (19..22)
    { id: 19, x: -156, z: -210, neighbors: [6, 20] },
    { id: 20, x: -75, z: -210, neighbors: [15, 19, 21] },
    { id: 21, x: 75, z: -210, neighbors: [17, 20, 22] },
    { id: 22, x: 156, z: -210, neighbors: [10, 21] },
  ];

  // --- 7. MINIMAP ROAD SEGMENTS COVERING ENTIRE 2-ZONE BASE ---
  const roadSegments: RoadSegment[] = [
    // South Outer Town
    { x1: -76, z1: 0, x2: -76, z2: 76, width: ROAD_WIDTH },
    { x1: 76, z1: 0, x2: 76, z2: 76, width: ROAD_WIDTH },
    { x1: -76, z1: 0, x2: 76, z2: 0, width: ROAD_WIDTH },
    { x1: -76, z1: 76, x2: 76, z2: 76, width: ROAD_WIDTH },
    // Central Checkpoint Spine (continuous from South St to Main Runway!)
    { x1: 0, z1: -138, x2: 0, z2: 76, width: ROAD_WIDTH },
    // Classified North Base E-W Avenues & Runway
    { x1: -156, z1: -64, x2: 156, z2: -64, width: ROAD_WIDTH },
    { x1: -126, z1: -96, x2: 108, z2: -96, width: ROAD_WIDTH },
    { x1: -140, z1: -138, x2: 140, z2: -138, width: 14 },
    { x1: -156, z1: -210, x2: 156, z2: -210, width: ROAD_WIDTH },
    // Classified North Base N-S Avenues & Hangar Runways
    { x1: -156, z1: -210, x2: -156, z2: -64, width: ROAD_WIDTH },
    { x1: -108, z1: -138, x2: -108, z2: -64, width: ROAD_WIDTH },
    { x1: -75, z1: -210, x2: -75, z2: -138, width: ROAD_WIDTH },
    { x1: 75, z1: -210, x2: 75, z2: -138, width: ROAD_WIDTH },
    { x1: 108, z1: -138, x2: 108, z2: -64, width: ROAD_WIDTH },
    { x1: 156, z1: -210, x2: 156, z2: -64, width: ROAD_WIDTH },
  ];

  return { roadNodes, roadSegments };
}

function createRoadGrid(
  staticGroundGroup: THREE.Group,
  _staticCastersGroup: THREE.Group,
  isBayside: boolean,
  isAlpine = false,
  isArea51 = false
): {
  roadNodes: RoadNode[];
  roadSegments: RoadSegment[];
} {
  if (isArea51) {
    return createArea51RoadGrid(staticGroundGroup);
  }
  const roadGroup = new THREE.Group();
  const kerbMat = flatMat(
    isArea51 ? 0x5c6166 : isAlpine ? 0xf1f5f9 : isBayside ? 0xf7f5ef : 0xd5d9df,
    0.88
  );
  const coastalTurqTrimMat = flatMat(0x22d3ee, 0.58);
  const coastalSandstoneMat = flatMat(0xe9d8b4, 0.92);
  const coastalSandstoneTrimMat = flatMat(0xdcc59b, 0.92);
  const dashMat = flatMat(
    isArea51 ? 0xfacc15 : isAlpine ? 0xe2e8f0 : isBayside ? 0xfff8dc : 0xfff4c4,
    0.78
  );
  const crossMat = flatMat(
    isArea51 ? 0xfacc15 : isAlpine ? 0xf8fafc : isBayside ? 0xfafcff : 0xf4f6f8,
    0.82
  );

  const nsLen = ROAD_SOUTH_EDGE - ROAD_NORTH_EDGE;
  const nsCenterZ = (ROAD_NORTH_EDGE + ROAD_SOUTH_EDGE) / 2;
  const asphaltTexNS = getAsphaltTexture(1, nsLen / ROAD_WIDTH);
  const asphaltMatNS = new THREE.MeshStandardMaterial({
    color: isArea51
      ? 0xaeb4ba
      : isAlpine
        ? 0x9fb0c2
        : asphaltTexNS
          ? isBayside
            ? 0xeef5fc
            : 0xffffff
          : isBayside
            ? 0x4e5863
            : 0x454a52,
    map: isAlpine ? null : asphaltTexNS,
    emissive: isArea51 ? 0x1e2226 : isAlpine ? 0x0f172a : isBayside ? 0x16202a : 0x000000,
    emissiveIntensity: isArea51 ? 0.24 : isAlpine ? 0.16 : isBayside ? 0.42 : 0,
    roughness: isArea51 ? 0.92 : isAlpine ? 0.78 : isBayside ? 0.88 : 0.9,
    metalness: isAlpine ? 0.08 : 0.04,
  });
  if (isAlpine) {
    asphaltMatNS.color.setHex(0x3e4b59);
  }

  // 3 continuous N-S avenues spanning z = -154..+82 (length 236m, center z = -36)
  for (const rx of ROAD_X_COORDS) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_WIDTH, nsLen), asphaltMatNS);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(rx, 0.002, nsCenterZ);
    strip.receiveShadow = true;
    strip.userData.noMerge = true;
    roadGroup.add(strip);
  }

  // 8 E-W road segments between N-S avenues (rotated so longitudinal tire wear aligns along X!)
  const ewSpans: [number, number][] = [
    [-70, -6],
    [6, 70],
  ];
  const ewLen = 64;
  const asphaltTexEW = getAsphaltTexture(1, ewLen / ROAD_WIDTH);
  const asphaltMatEW = new THREE.MeshStandardMaterial({
    color: isArea51
      ? 0xaeb4ba
      : isAlpine
        ? 0x3e4b59
        : asphaltTexEW
          ? isBayside
            ? 0xeef5fc
            : 0xffffff
          : isBayside
            ? 0x4e5863
            : 0x454a52,
    map: isAlpine ? null : asphaltTexEW,
    emissive: isArea51 ? 0x1e2226 : isAlpine ? 0x0f172a : isBayside ? 0x16202a : 0x000000,
    emissiveIntensity: isArea51 ? 0.24 : isAlpine ? 0.16 : isBayside ? 0.42 : 0,
    roughness: isArea51 ? 0.92 : isAlpine ? 0.78 : isBayside ? 0.88 : 0.9,
    metalness: isAlpine ? 0.08 : 0.04,
  });
  for (const rz of ROAD_Z_COORDS) {
    for (const [x1, x2] of ewSpans) {
      const len = x2 - x1;
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_WIDTH, len), asphaltMatEW);
      strip.rotation.order = 'YXZ';
      strip.rotation.x = -Math.PI / 2;
      strip.rotation.y = Math.PI / 2;
      strip.position.set((x1 + x2) / 2, 0.002, rz);
      strip.receiveShadow = true;
      strip.userData.noMerge = true;
      roadGroup.add(strip);
    }
  }

  // Footpath / kerb rings around the 4 original 64x64 inner blocks (visual-only at y = 0.025)
  const blockCenters: [number, number][] = [
    [-38, -38],
    [38, -38],
    [-38, 38],
    [38, 38],
  ];
  const kerbW = 1.4;
  for (const [bx, bz] of blockCenters) {
    const topStrip = new THREE.Mesh(new THREE.BoxGeometry(64, 0.05, kerbW), kerbMat);
    topStrip.position.set(bx, 0.025, bz - 32 + kerbW / 2);
    topStrip.receiveShadow = true;
    roadGroup.add(topStrip);

    const botStrip = new THREE.Mesh(new THREE.BoxGeometry(64, 0.05, kerbW), kerbMat);
    botStrip.position.set(bx, 0.025, bz + 32 - kerbW / 2);
    botStrip.receiveShadow = true;
    roadGroup.add(botStrip);

    // Bayside crisp turquoise coastal kerb accent & warm sandstone boulevard verge aprons!
    if (isBayside) {
      const turqTop = new THREE.Mesh(new THREE.BoxGeometry(64, 0.056, 0.24), coastalTurqTrimMat);
      turqTop.position.set(bx, 0.028, bz - 32 + 0.12);
      roadGroup.add(turqTop);

      const turqBot = new THREE.Mesh(new THREE.BoxGeometry(64, 0.056, 0.24), coastalTurqTrimMat);
      turqBot.position.set(bx, 0.028, bz + 32 - 0.12);
      roadGroup.add(turqBot);

      // Warm sandstone promenade verge behind N & S kerbs (2.2m deep)
      const vergeN = new THREE.Mesh(new THREE.BoxGeometry(61.2, 0.036, 2.2), coastalSandstoneMat);
      vergeN.position.set(bx, 0.018, bz - 32 + kerbW + 1.1);
      vergeN.receiveShadow = true;
      roadGroup.add(vergeN);

      const vergeS = new THREE.Mesh(new THREE.BoxGeometry(61.2, 0.036, 2.2), coastalSandstoneMat);
      vergeS.position.set(bx, 0.018, bz + 32 - kerbW - 1.1);
      vergeS.receiveShadow = true;
      roadGroup.add(vergeS);

      // Sandstone corner accent squares framing each intersection corner!
      for (const cxOff of [-28.5, 28.5]) {
        for (const czOff of [-28.5, 28.5]) {
          const cornerPad = new THREE.Mesh(
            new THREE.BoxGeometry(4.4, 0.04, 4.4),
            coastalSandstoneTrimMat
          );
          cornerPad.position.set(bx + cxOff, 0.02, bz + czOff);
          cornerPad.receiveShadow = true;
          roadGroup.add(cornerPad);
        }
      }
    }

    // In Bayside Heights, NE (38,-38) & SE (38,+38) blocks are split by 7.2m narrow E-W laneways at z = ±38!
    const hasNarrowLaneway = isBayside && bx > 0;
    if (hasNarrowLaneway) {
      const halfSpan = 32 - kerbW - BAYSIDE_LANEWAY_HALF_W; // 27.0m on each side of laneway
      const northCenterZ = bz - BAYSIDE_LANEWAY_HALF_W - halfSpan / 2;
      const southCenterZ = bz + BAYSIDE_LANEWAY_HALF_W + halfSpan / 2;
      for (const sideX of [bx - 32 + kerbW / 2, bx + 32 - kerbW / 2]) {
        const segN = new THREE.Mesh(new THREE.BoxGeometry(kerbW, 0.05, halfSpan), kerbMat);
        segN.position.set(sideX, 0.025, northCenterZ);
        segN.receiveShadow = true;
        roadGroup.add(segN);

        const segS = new THREE.Mesh(new THREE.BoxGeometry(kerbW, 0.05, halfSpan), kerbMat);
        segS.position.set(sideX, 0.025, southCenterZ);
        segS.receiveShadow = true;
        roadGroup.add(segS);

        // Crisp turquoise road-facing kerb edge trim on East/West edges of split blocks
        const edgeX = sideX < bx ? bx - 32 + 0.12 : bx + 32 - 0.12;
        const tN = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.056, halfSpan), coastalTurqTrimMat);
        tN.position.set(edgeX, 0.028, northCenterZ);
        roadGroup.add(tN);

        const tS = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.056, halfSpan), coastalTurqTrimMat);
        tS.position.set(edgeX, 0.028, southCenterZ);
        roadGroup.add(tS);
      }
      // Warm sandstone boulevard verge along Central Ave side (west side of NE/SE blocks)
      for (const subZ of [northCenterZ, southCenterZ]) {
        const vergeW = new THREE.Mesh(
          new THREE.BoxGeometry(2.2, 0.036, halfSpan - 1.2),
          coastalSandstoneMat
        );
        vergeW.position.set(bx - 32 + kerbW + 1.1, 0.018, subZ);
        vergeW.receiveShadow = true;
        roadGroup.add(vergeW);
      }
    } else {
      const leftStrip = new THREE.Mesh(new THREE.BoxGeometry(kerbW, 0.05, 64 - kerbW * 2), kerbMat);
      leftStrip.position.set(bx - 32 + kerbW / 2, 0.025, bz);
      leftStrip.receiveShadow = true;
      roadGroup.add(leftStrip);

      const rightStrip = new THREE.Mesh(
        new THREE.BoxGeometry(kerbW, 0.05, 64 - kerbW * 2),
        kerbMat
      );
      rightStrip.position.set(bx + 32 - kerbW / 2, 0.025, bz);
      rightStrip.receiveShadow = true;
      roadGroup.add(rightStrip);

      if (isBayside) {
        const turqL = new THREE.Mesh(
          new THREE.BoxGeometry(0.24, 0.056, 64 - kerbW * 2),
          coastalTurqTrimMat
        );
        turqL.position.set(bx - 32 + 0.12, 0.028, bz);
        roadGroup.add(turqL);

        const turqR = new THREE.Mesh(
          new THREE.BoxGeometry(0.24, 0.056, 64 - kerbW * 2),
          coastalTurqTrimMat
        );
        turqR.position.set(bx + 32 - 0.12, 0.028, bz);
        roadGroup.add(turqR);
      }
    }
  }

  // Bayside Heights Exclusive: Two 7.2m-wide Single-Lane Narrow Residential Laneways (z = -38 and z = +38)
  if (isBayside) {
    const laneAsphaltTex = getAsphaltTexture(0.7, ewLen / BAYSIDE_LANEWAY_WIDTH);
    const laneAsphaltMat = new THREE.MeshStandardMaterial({
      color: laneAsphaltTex ? 0xeef5fc : 0x4e5863,
      map: laneAsphaltTex,
      emissive: 0x16202a,
      emissiveIntensity: 0.42,
      roughness: 0.88,
      metalness: 0.04,
    });
    const tightKerbW = 1.0;
    const tightKerbMat = flatMat(0xe9d8b4, 0.88);
    const laneBollardMat = flatMat(0xfaf8f2, 0.55);
    const laneBollardStripeMat = flatMat(0x22d3ee, 0.55);
    const laneEdgeLineMat = flatMat(0xf8fafc, 0.8);

    for (const lz of BAYSIDE_LANEWAY_ZS) {
      // Narrow 7.2m asphalt lane spanning x = 6..70 (joins Central Ave & East Ave cleanly!)
      const laneStrip = new THREE.Mesh(
        new THREE.PlaneGeometry(BAYSIDE_LANEWAY_WIDTH, ewLen),
        laneAsphaltMat
      );
      laneStrip.rotation.order = 'YXZ';
      laneStrip.rotation.x = -Math.PI / 2;
      laneStrip.rotation.y = Math.PI / 2;
      laneStrip.position.set(38, 0.008, lz);
      laneStrip.receiveShadow = true;
      laneStrip.userData.noMerge = true;
      roadGroup.add(laneStrip);

      // Extra-tight kerbs & crisp white side lines along North and South edges of the laneway
      for (const side of [-1, 1]) {
        const edgeZ = lz + side * BAYSIDE_LANEWAY_HALF_W;
        const tightKerb = new THREE.Mesh(
          new THREE.BoxGeometry(ewLen, 0.08, tightKerbW),
          tightKerbMat
        );
        tightKerb.position.set(38, 0.04, edgeZ + side * (tightKerbW / 2));
        tightKerb.receiveShadow = true;
        roadGroup.add(tightKerb);

        const edgeLine = new THREE.Mesh(
          new THREE.BoxGeometry(ewLen - 1.0, 0.014, 0.16),
          laneEdgeLineMat
        );
        edgeLine.position.set(38, 0.015, edgeZ - side * 0.25);
        roadGroup.add(edgeLine);

        // Tight coastal yellow/black corner bollards framing both entrances & mid-alley
        for (const bx of [8.2, 29.0, 47.0, 67.8]) {
          const bz = edgeZ + side * 0.42;
          const post = new THREE.Mesh(
            new THREE.CylinderGeometry(0.13, 0.15, 0.88, 7),
            laneBollardMat
          );
          post.position.set(bx, 0.44, bz);
          post.castShadow = false;
          roadGroup.add(post);

          const band = new THREE.Mesh(
            new THREE.CylinderGeometry(0.14, 0.14, 0.2, 7),
            laneBollardStripeMat
          );
          band.position.set(bx, 0.66, bz);
          roadGroup.add(band);
        }
      }
    }
  }

  // Footpath / kerb rings around the 2 North Civic blocks (64m wide x 60m deep: z in [-142, -82], center z = -112)
  // South kerb leaves a clean 22m wide pull-in bay opening centered at x = -38 (School) and x = +38 (Hospital)!
  for (const bx of [-38, 38]) {
    const bz = -112;
    const blockDepth = 60;

    const topStrip = new THREE.Mesh(new THREE.BoxGeometry(64, 0.05, kerbW), kerbMat);
    topStrip.position.set(bx, 0.025, -142 + kerbW / 2);
    topStrip.receiveShadow = true;
    roadGroup.add(topStrip);

    // Split south kerb around the 22m pull-in bay opening (bx - 11 .. bx + 11)
    const sidePieceLen = 21;
    const botLeft = new THREE.Mesh(new THREE.BoxGeometry(sidePieceLen, 0.05, kerbW), kerbMat);
    botLeft.position.set(bx - 32 + sidePieceLen / 2, 0.025, -82 - kerbW / 2);
    botLeft.receiveShadow = true;
    roadGroup.add(botLeft);

    const botRight = new THREE.Mesh(new THREE.BoxGeometry(sidePieceLen, 0.05, kerbW), kerbMat);
    botRight.position.set(bx + 32 - sidePieceLen / 2, 0.025, -82 - kerbW / 2);
    botRight.receiveShadow = true;
    roadGroup.add(botRight);

    const leftStrip = new THREE.Mesh(
      new THREE.BoxGeometry(kerbW, 0.05, blockDepth - kerbW * 2),
      kerbMat
    );
    leftStrip.position.set(bx - 32 + kerbW / 2, 0.025, bz);
    leftStrip.receiveShadow = true;
    roadGroup.add(leftStrip);

    const rightStrip = new THREE.Mesh(
      new THREE.BoxGeometry(kerbW, 0.05, blockDepth - kerbW * 2),
      kerbMat
    );
    rightStrip.position.set(bx + 32 - kerbW / 2, 0.025, bz);
    rightStrip.receiveShadow = true;
    roadGroup.add(rightStrip);

    if (isBayside) {
      // Crisp coastal turquoise kerb accents along the North Civic resort blocks
      const cTop = new THREE.Mesh(new THREE.BoxGeometry(64, 0.056, 0.24), coastalTurqTrimMat);
      cTop.position.set(bx, 0.028, -142 + 0.12);
      roadGroup.add(cTop);

      const cBotL = new THREE.Mesh(
        new THREE.BoxGeometry(sidePieceLen, 0.056, 0.24),
        coastalTurqTrimMat
      );
      cBotL.position.set(bx - 32 + sidePieceLen / 2, 0.028, -82 - 0.12);
      roadGroup.add(cBotL);

      const cBotR = new THREE.Mesh(
        new THREE.BoxGeometry(sidePieceLen, 0.056, 0.24),
        coastalTurqTrimMat
      );
      cBotR.position.set(bx + 32 - sidePieceLen / 2, 0.028, -82 - 0.12);
      roadGroup.add(cBotR);

      const cLeft = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.056, blockDepth - kerbW * 2),
        coastalTurqTrimMat
      );
      cLeft.position.set(bx - 32 + 0.12, 0.028, bz);
      roadGroup.add(cLeft);

      const cRight = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.056, blockDepth - kerbW * 2),
        coastalTurqTrimMat
      );
      cRight.position.set(bx + 32 - 0.12, 0.028, bz);
      roadGroup.add(cRight);
    }
  }

  // Outer perimeter footpaths outside road edges (leaving clean openings for Police Station x=-48..-28 AND Tip Depot x=28..48!)
  const outerEWLen = ROAD_EAST_EDGE - ROAD_WEST_EDGE + kerbW * 2;
  const northOuterKerb = new THREE.Mesh(new THREE.BoxGeometry(outerEWLen, 0.05, kerbW), kerbMat);
  northOuterKerb.position.set(0, 0.025, ROAD_NORTH_EDGE - kerbW / 2);
  northOuterKerb.receiveShadow = true;
  roadGroup.add(northOuterKerb);

  const westOuterKerb = new THREE.Mesh(new THREE.BoxGeometry(kerbW, 0.05, nsLen), kerbMat);
  westOuterKerb.position.set(ROAD_WEST_EDGE - kerbW / 2, 0.025, nsCenterZ);
  westOuterKerb.receiveShadow = true;
  roadGroup.add(westOuterKerb);

  if (isBayside) {
    // Split east outer kerb cleanly around Beachside Cafe bay (z=-35..-21) and Sunset Bar bay (z=25..39)
    const eastSegs: [number, number][] = [
      [ROAD_NORTH_EDGE, -35],
      [-21, 25],
      [39, ROAD_SOUTH_EDGE],
    ];
    for (const [z1, z2] of eastSegs) {
      const segLen = z2 - z1;
      const seg = new THREE.Mesh(new THREE.BoxGeometry(kerbW, 0.05, segLen), kerbMat);
      seg.position.set(ROAD_EAST_EDGE + kerbW / 2, 0.025, (z1 + z2) / 2);
      seg.receiveShadow = true;
      roadGroup.add(seg);
    }
  } else if (isAlpine) {
    // Split east outer kerb cleanly around Ski Patrol bay (z=-42..-26) and wide ski slope access (-18..+64)
    const eastSegs: [number, number][] = [
      [ROAD_NORTH_EDGE, -42],
      [-26, -18],
      [64, ROAD_SOUTH_EDGE],
    ];
    for (const [z1, z2] of eastSegs) {
      const segLen = z2 - z1;
      const seg = new THREE.Mesh(new THREE.BoxGeometry(kerbW, 0.05, segLen), kerbMat);
      seg.position.set(ROAD_EAST_EDGE + kerbW / 2, 0.025, (z1 + z2) / 2);
      seg.receiveShadow = true;
      roadGroup.add(seg);
    }
  } else {
    const eastOuterKerb = new THREE.Mesh(new THREE.BoxGeometry(kerbW, 0.05, nsLen), kerbMat);
    eastOuterKerb.position.set(ROAD_EAST_EDGE + kerbW / 2, 0.025, nsCenterZ);
    eastOuterKerb.receiveShadow = true;
    roadGroup.add(eastOuterKerb);
  }

  // South outer kerb cleanly split around Police Station (-48..-28), Tip Depot (28..48), AND Council Depot (52..68)
  const southFarLeftStart = ROAD_WEST_EDGE - kerbW; // -83.4
  const southFarLeftLen = -48 - southFarLeftStart; // 35.4
  const southFarLeftKerb = new THREE.Mesh(
    new THREE.BoxGeometry(southFarLeftLen, 0.05, kerbW),
    kerbMat
  );
  southFarLeftKerb.position.set(
    southFarLeftStart + southFarLeftLen / 2,
    0.025,
    ROAD_SOUTH_EDGE + kerbW / 2
  );
  southFarLeftKerb.receiveShadow = true;
  roadGroup.add(southFarLeftKerb);

  const southMidLen = 28 - -28; // 56.0
  const southMidKerb = new THREE.Mesh(new THREE.BoxGeometry(southMidLen, 0.05, kerbW), kerbMat);
  southMidKerb.position.set(0, 0.025, ROAD_SOUTH_EDGE + kerbW / 2);
  southMidKerb.receiveShadow = true;
  roadGroup.add(southMidKerb);

  const southTipDepotGapLen = 52 - 48; // 4.0m kerb island between Tip & Council Depot
  const southTipDepotGapKerb = new THREE.Mesh(
    new THREE.BoxGeometry(southTipDepotGapLen, 0.05, kerbW),
    kerbMat
  );
  southTipDepotGapKerb.position.set(50, 0.025, ROAD_SOUTH_EDGE + kerbW / 2);
  southTipDepotGapKerb.receiveShadow = true;
  roadGroup.add(southTipDepotGapKerb);

  const southRightLen = ROAD_EAST_EDGE + kerbW - 68; // 15.4
  const southRightKerb = new THREE.Mesh(new THREE.BoxGeometry(southRightLen, 0.05, kerbW), kerbMat);
  southRightKerb.position.set(68 + southRightLen / 2, 0.025, ROAD_SOUTH_EDGE + kerbW / 2);
  southRightKerb.receiveShadow = true;
  roadGroup.add(southRightKerb);

  // Bayside coastal turquoise outer kerb trims & warm sandstone outer boulevard verges
  if (isBayside) {
    const northTurq = new THREE.Mesh(
      new THREE.BoxGeometry(outerEWLen, 0.056, 0.24),
      coastalTurqTrimMat
    );
    northTurq.position.set(0, 0.028, ROAD_NORTH_EDGE - 0.12);
    roadGroup.add(northTurq);

    const westTurq = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.056, nsLen), coastalTurqTrimMat);
    westTurq.position.set(ROAD_WEST_EDGE - 0.12, 0.028, nsCenterZ);
    roadGroup.add(westTurq);

    const southFarLeftTurq = new THREE.Mesh(
      new THREE.BoxGeometry(southFarLeftLen, 0.056, 0.24),
      coastalTurqTrimMat
    );
    southFarLeftTurq.position.set(
      southFarLeftStart + southFarLeftLen / 2,
      0.028,
      ROAD_SOUTH_EDGE + 0.12
    );
    roadGroup.add(southFarLeftTurq);

    const southMidTurq = new THREE.Mesh(
      new THREE.BoxGeometry(southMidLen, 0.056, 0.24),
      coastalTurqTrimMat
    );
    southMidTurq.position.set(0, 0.028, ROAD_SOUTH_EDGE + 0.12);
    roadGroup.add(southMidTurq);

    const southGapTurq = new THREE.Mesh(
      new THREE.BoxGeometry(southTipDepotGapLen, 0.056, 0.24),
      coastalTurqTrimMat
    );
    southGapTurq.position.set(50, 0.028, ROAD_SOUTH_EDGE + 0.12);
    roadGroup.add(southGapTurq);

    const southRightTurq = new THREE.Mesh(
      new THREE.BoxGeometry(southRightLen, 0.056, 0.24),
      coastalTurqTrimMat
    );
    southRightTurq.position.set(68 + southRightLen / 2, 0.028, ROAD_SOUTH_EDGE + 0.12);
    roadGroup.add(southRightTurq);

    // Warm sandstone outer coastal promenade strips bordering Civic Blvd north & West Ave outer
    const northPromenade = new THREE.Mesh(
      new THREE.BoxGeometry(outerEWLen + 6, 0.032, 3.2),
      coastalSandstoneMat
    );
    northPromenade.position.set(0, 0.012, ROAD_NORTH_EDGE - kerbW - 1.6);
    northPromenade.receiveShadow = true;
    roadGroup.add(northPromenade);

    const westPromenade = new THREE.Mesh(
      new THREE.BoxGeometry(2.0, 0.032, nsLen + 4),
      coastalSandstoneMat
    );
    westPromenade.position.set(ROAD_WEST_EDGE - kerbW - 1.0, 0.012, nsCenterZ);
    westPromenade.receiveShadow = true;
    roadGroup.add(westPromenade);
  }

  // Dashed yellow centerlines on all road segments between intersections
  const dashGeoNS = new THREE.BoxGeometry(0.28, 0.015, 2.8);
  const dashGeoEW = new THREE.BoxGeometry(2.8, 0.015, 0.28);
  const segmentRangesZ: [number, number][] = [
    [-138, -86],
    [-66, -10],
    [10, 66],
  ];
  const segmentRangesX: [number, number][] = [
    [-66, -10],
    [10, 66],
  ];
  for (const rx of ROAD_X_COORDS) {
    for (const [startZ, endZ] of segmentRangesZ) {
      for (let z = startZ; z <= endZ; z += 6.2) {
        const dash = new THREE.Mesh(dashGeoNS, dashMat);
        dash.position.set(rx, 0.01, z);
        roadGroup.add(dash);
      }
    }
  }
  for (const rz of ROAD_Z_COORDS) {
    for (const [startX, endX] of segmentRangesX) {
      for (let x = startX; x <= endX; x += 6.2) {
        const dash = new THREE.Mesh(dashGeoEW, dashMat);
        dash.position.set(x, 0.01, rz);
        roadGroup.add(dash);
      }
    }
  }

  // Zebra crosswalk stripes at all 12 intersections
  const stripeGeoNS = new THREE.BoxGeometry(0.55, 0.014, 2.2);
  const stripeGeoEW = new THREE.BoxGeometry(2.2, 0.014, 0.55);
  for (const ix of ROAD_X_COORDS) {
    for (const iz of ROAD_Z_COORDS) {
      // North & South approaches
      const approachesZ: number[] = [];
      if (iz > -148) approachesZ.push(iz - 7.4);
      if (iz < 76) approachesZ.push(iz + 7.4);
      for (const cz of approachesZ) {
        for (let k = -4.2; k <= 4.21; k += 1.4) {
          const s = new THREE.Mesh(stripeGeoNS, crossMat);
          s.position.set(ix + k, 0.01, cz);
          roadGroup.add(s);
        }
      }
      // West & East approaches
      const approachesX: number[] = [];
      if (ix > -76) approachesX.push(ix - 7.4);
      if (ix < 76) approachesX.push(ix + 7.4);
      for (const cx of approachesX) {
        for (let k = -4.2; k <= 4.21; k += 1.4) {
          const s = new THREE.Mesh(stripeGeoEW, crossMat);
          s.position.set(cx, 0.01, iz + k);
          roadGroup.add(s);
        }
      }
    }
  }

  // Area 51 Military Runway Hazard Striping & Stenciled Concrete Roadway Markings!
  if (isArea51) {
    const hazardTex = createHazardStripeTexture();
    const hazardStripMat = new THREE.MeshStandardMaterial({
      map: hazardTex,
      roughness: 0.78,
      flatShading: true,
    });
    const hazardBars: Array<{ x: number; z: number; rotY: number }> = [
      { x: 0, z: -85, rotY: 0 },
      { x: 0, z: -139, rotY: 0 },
      { x: -16, z: -148, rotY: Math.PI / 2 },
      { x: 16, z: 0, rotY: Math.PI / 2 },
      { x: 76, z: -88, rotY: 0 },
      { x: -76, z: -16, rotY: 0 },
    ];
    for (const hb of hazardBars) {
      const bar = new THREE.Mesh(new THREE.PlaneGeometry(11.4, 1.15), hazardStripMat);
      bar.rotation.order = 'YXZ';
      bar.rotation.x = -Math.PI / 2;
      bar.rotation.y = hb.rotY;
      bar.position.set(hb.x, 0.014, hb.z);
      bar.receiveShadow = true;
      bar.userData.noMerge = true;
      roadGroup.add(bar);
    }

    const stencilSpecs: Array<{ x: number; z: number; rotY: number; text: string; color: string }> = [
      { x: 0, z: 38, rotY: 0, text: 'SECTOR 51', color: '#facc15' },
      { x: 0, z: -38, rotY: 0, text: 'RESTRICTED', color: '#facc15' },
      { x: 38, z: -148, rotY: 0, text: 'HANGAR 18', color: '#fde047' },
      { x: -38, z: -76, rotY: 0, text: 'RESTRICTED', color: '#facc15' },
      { x: 38, z: 76, rotY: 0, text: 'SECTOR 51', color: '#facc15' },
      { x: 76, z: 38, rotY: Math.PI / 2, text: 'RESTRICTED', color: '#facc15' },
    ];
    const stencilMats = new Map<string, THREE.MeshStandardMaterial>();
    for (const st of stencilSpecs) {
      const key = `${st.text}_${st.color}`;
      let mat = stencilMats.get(key);
      if (!mat) {
        mat = new THREE.MeshStandardMaterial({
          map: createRunwayStencilTexture(st.text, st.color),
          transparent: true,
          roughness: 0.85,
          depthWrite: false,
        });
        stencilMats.set(key, mat);
      }
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(10.4, 3.2), mat);
      plate.rotation.order = 'YXZ';
      plate.rotation.x = -Math.PI / 2;
      plate.rotation.y = st.rotY;
      plate.position.set(st.x, 0.018, st.z);
      plate.receiveShadow = true;
      plate.userData.noMerge = true;
      roadGroup.add(plate);
    }
  }

  staticGroundGroup.add(roadGroup);

  // Build clean 12-node bidirectional intersection road graph (4 rows x 3 cols: z outer, x inner)
  const numRows = ROAD_Z_COORDS.length; // 4
  const numCols = ROAD_X_COORDS.length; // 3
  const roadNodes: RoadNode[] = [];
  for (let row = 0; row < numRows; row++) {
    for (let col = 0; col < numCols; col++) {
      const id = row * numCols + col;
      const neighbors: number[] = [];
      if (col > 0) neighbors.push(id - 1);
      if (col < numCols - 1) neighbors.push(id + 1);
      if (row > 0) neighbors.push(id - numCols);
      if (row < numRows - 1) neighbors.push(id + numCols);
      roadNodes.push({
        id,
        x: ROAD_X_COORDS[col],
        z: ROAD_Z_COORDS[row],
        neighbors,
      });
    }
  }

  // 7 main road centerlines for the HUD minimap (3 N-S avenues + 4 E-W streets)
  const roadSegments: RoadSegment[] = [
    { x1: -76, z1: -148, x2: -76, z2: 76, width: ROAD_WIDTH },
    { x1: 0, z1: -148, x2: 0, z2: 76, width: ROAD_WIDTH },
    { x1: 76, z1: -148, x2: 76, z2: 76, width: ROAD_WIDTH },
    { x1: -76, z1: -148, x2: 76, z2: -148, width: ROAD_WIDTH },
    { x1: -76, z1: -76, x2: 76, z2: -76, width: ROAD_WIDTH },
    { x1: -76, z1: 0, x2: 76, z2: 0, width: ROAD_WIDTH },
    { x1: -76, z1: 76, x2: 76, z2: 76, width: ROAD_WIDTH },
  ];

  // In Bayside Heights, wire the 2 narrow 7.2m laneways into the road graph (16 nodes total!) & minimap
  if (isBayside) {
    const replaceNeighbor = (nodeId: number, oldN: number, newN: number) => {
      const node = roadNodes[nodeId];
      const idx = node.neighbors.indexOf(oldN);
      if (idx !== -1) node.neighbors[idx] = newN;
      else if (!node.neighbors.includes(newN)) node.neighbors.push(newN);
    };

    // Node indices in 4x3 grid:
    // row 1 (z=-76): 3=(-76,-76), 4=(0,-76), 5=(76,-76)
    // row 2 (z=0):   6=(-76,0),   7=(0,0),   8=(76,0)
    // row 3 (z=76):  9=(-76,76), 10=(0,76), 11=(76,76)
    // NE laneway at z = -38: node 12=(0,-38), node 13=(76,-38)
    replaceNeighbor(4, 7, 12);
    replaceNeighbor(7, 4, 12);
    replaceNeighbor(5, 8, 13);
    replaceNeighbor(8, 5, 13);
    roadNodes.push(
      { id: 12, x: 0, z: -38, neighbors: [4, 7, 13] },
      { id: 13, x: 76, z: -38, neighbors: [5, 8, 12] }
    );

    // SE laneway at z = +38: node 14=(0,38), node 15=(76,38)
    replaceNeighbor(7, 10, 14);
    replaceNeighbor(10, 7, 14);
    replaceNeighbor(8, 11, 15);
    replaceNeighbor(11, 8, 15);
    roadNodes.push(
      { id: 14, x: 0, z: 38, neighbors: [7, 10, 15] },
      { id: 15, x: 76, z: 38, neighbors: [8, 11, 14] }
    );

    roadSegments.push(
      { x1: 0, z1: -38, x2: 76, z2: -38, width: BAYSIDE_LANEWAY_WIDTH },
      { x1: 0, z1: 38, x2: 76, z2: 38, width: BAYSIDE_LANEWAY_WIDTH }
    );
  }

  return { roadNodes, roadSegments };
}

function createSunnyParkBlock(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[],
  isBayside: boolean,
  isAlpine = false,
  isArea51 = false
): void {
  // NW Block: x in [-70, -6], z in [-70, -6], center (-38, -38)
  const parkGroundGroup = new THREE.Group();
  const parkCastersGroup = new THREE.Group();
  const cx = -38;
  const cz = -38;

  if (isArea51) {
    // =========================================================================
    // SECTOR 51 RADIOACTIVE TESTING CRATER & DRY DESERT CONCRETE APRON (-22,-21)
    // =========================================================================
    const desertTex = getDesertHardpanTexture(5, 5);
    const desertSlabMat = desertTex
      ? new THREE.MeshStandardMaterial({
          color: 0xf7dfbe,
          map: desertTex,
          roughness: 0.94,
          metalness: 0.02,
        })
      : flatMat(0xc88754, 0.94);
    const baseSlab = new THREE.Mesh(new THREE.BoxGeometry(61.2, 0.04, 61.2), desertSlabMat);
    baseSlab.position.set(cx, 0.015, cz);
    baseSlab.receiveShadow = true;
    baseSlab.userData.noMerge = true;
    parkGroundGroup.add(baseSlab);

    const concreteMat = flatMat(0x7c8286, 0.9);
    const darkConcreteMat = flatMat(0x4b5156, 0.92);
    const scorchedMat = flatMat(0x2a2724, 0.95);
    const hazardMat = flatMat(0xeab308, 0.62);
    const oliveMat = flatMat(0x556052, 0.85);
    const steelMat = flatMat(0x3a4046, 0.65, 0.35);
    const radGlowMat = new THREE.MeshStandardMaterial({
      color: 0x4ade80,
      emissive: 0x22c55e,
      emissiveIntensity: 1.5,
      roughness: 0.32,
      flatShading: true,
    });

    // Dry concrete test apron roads & perimeter testing pad (stay clear of West Ave Hangar 51!)
    const apronMain = new THREE.Mesh(new THREE.BoxGeometry(34, 0.055, 34), concreteMat);
    apronMain.position.set(-25, 0.025, -24);
    apronMain.receiveShadow = true;
    parkGroundGroup.add(apronMain);

    const accessStripN = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.055, 30), concreteMat);
    accessStripN.position.set(-25, 0.025, -55);
    accessStripN.receiveShadow = true;
    parkGroundGroup.add(accessStripN);

    // --- Radioactive Testing Crater at exact (-22, 0, -21) replacing the green duck pond! ---
    const craterX = -22;
    const craterZ = -21;

    // Raised scorched rubble blast rim (low drivable lip, no water!)
    const outerRim = new THREE.Mesh(new THREE.CylinderGeometry(8.8, 9.6, 0.32, 16), darkConcreteMat);
    outerRim.scale.set(1.08, 1, 0.92);
    outerRim.position.set(craterX, 0.14, craterZ);
    outerRim.receiveShadow = true;
    parkGroundGroup.add(outerRim);

    const scorchRing = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.6, 0.24, 16), scorchedMat);
    scorchRing.scale.set(1.06, 1, 0.9);
    scorchRing.position.set(craterX, 0.19, craterZ);
    scorchRing.receiveShadow = true;
    parkGroundGroup.add(scorchRing);

    // Glowing radioactive green fissure core in the dry concrete crater floor
    const radPool = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 4.1, 0.12, 14), radGlowMat);
    radPool.scale.set(1.08, 1, 0.9);
    radPool.position.set(craterX, 0.27, craterZ);
    parkGroundGroup.add(radPool);

    for (let f = 0; f < 6; f++) {
      const a = (f / 6) * Math.PI * 2 + 0.3;
      const fissure = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.08, 0.32), radGlowMat);
      fissure.position.set(
        craterX + Math.cos(a) * 4.4,
        0.29,
        craterZ + Math.sin(a) * 3.8
      );
      fissure.rotation.y = -a;
      parkGroundGroup.add(fissure);
    }

    // Yellow-black hazard bollards ringing the crater
    for (let b = 0; b < 8; b++) {
      const a = (b / 8) * Math.PI * 2;
      const bx = craterX + Math.cos(a) * 9.8;
      const bz = craterZ + Math.sin(a) * 8.4;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 1.05, 6), hazardMat);
      post.position.set(bx, 0.55, bz);
      post.castShadow = true;
      parkCastersGroup.add(post);

      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.26, 6), steelMat);
      band.position.set(bx, 0.72, bz);
      parkCastersGroup.add(band);
    }

    // Concrete Radiation Monitoring Observation Bunker at (-48, -54) (well clear of Hangar 51!)
    const obsX = -48;
    const obsZ = -54;
    const obsBody = new THREE.Mesh(new THREE.BoxGeometry(9.2, 3.6, 6.4), oliveMat);
    obsBody.position.set(obsX, 1.8, obsZ);
    obsBody.castShadow = true;
    obsBody.receiveShadow = true;
    parkCastersGroup.add(obsBody);
    addStaticBox(world, obsX, 1.8, obsZ, 4.6, 1.8, 3.2);

    const obsRoof = new THREE.Mesh(new THREE.BoxGeometry(9.8, 0.45, 7.0), darkConcreteMat);
    obsRoof.position.set(obsX, 3.8, obsZ);
    obsRoof.castShadow = true;
    parkCastersGroup.add(obsRoof);

    const obsSlit = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.55, 0.24), radGlowMat);
    obsSlit.position.set(obsX, 2.55, obsZ + 3.22);
    parkCastersGroup.add(obsSlit);

    const craterSignTex = createArea51SignTexture(
      'TEST SITE ALPHA — RADIATION ZONE',
      'AUTHORIZED HAZMAT PERSONNEL ONLY',
      '#1a1d20',
      '#eab308',
      '#38ff8c',
      768,
      144
    );
    const craterSignMat = new THREE.MeshStandardMaterial({
      map: craterSignTex,
      roughness: 0.48,
      flatShading: true,
    });
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(6.2, 1.25, 0.22), [
      steelMat,
      steelMat,
      steelMat,
      steelMat,
      craterSignMat,
      craterSignMat,
    ]);
    signBoard.position.set(obsX, 4.75, obsZ + 2.8);
    parkCastersGroup.add(signBoard);

    // 1 Radar Watchtower overlooking the Radioactive Testing Crater + Desert Saguaro Cacti!
    destructibleSpawns.push({
      kind: 'tower',
      towerStyle: 'radar_tower',
      x: -54,
      z: -16,
      yaw: Math.PI * 0.25,
      color: 0xeab308,
    });

    const desertCacti: Array<[number, number]> = [
      [-60, -62],
      [-38, -62],
      [-14, -61],
      [-13, -44],
      [-40, -34],
      [-46, -15],
      [-58, -58],
      [-36, -12],
    ];
    for (let i = 0; i < desertCacti.length; i++) {
      destructibleSpawns.push({
        kind: 'tree',
        x: desertCacti[i][0],
        z: desertCacti[i][1],
        yaw: i * 1.15,
        treeVariant: 'cactus',
      });
    }

    staticGroundGroup.add(parkGroundGroup);
    staticCastersGroup.add(parkCastersGroup);
    return;
  }

  if (isBayside) {
    // =========================================================================
    // BAYSIDE PALM LAGOON & MARINA BOARDWALK (keeps exact pondZone at (-22,-21)!)
    // =========================================================================
    const parkGrassTex = getLawnGrassTexture(5, 5);
    const lawn = new THREE.Mesh(
      new THREE.BoxGeometry(61.2, 0.04, 61.2),
      parkGrassTex
        ? new THREE.MeshStandardMaterial({
            color: 0xfff3c8,
            map: parkGrassTex,
            emissive: 0x2d4116,
            emissiveIntensity: 0.3,
            roughness: 0.92,
            metalness: 0.02,
          })
        : flatMat(0x9ad177, 0.92)
    );
    lawn.position.set(cx, 0.015, cz);
    lawn.receiveShadow = true;
    lawn.userData.noMerge = true;
    parkGroundGroup.add(lawn);

    const sandstoneMat = flatMat(0xe9d8b4, 0.92);
    const sandstoneBorderMat = flatMat(0xdcc59b, 0.92);
    const deckWoodMat = flatMat(0xc89563, 0.88);
    const railWoodMat = flatMat(0x9e6f45, 0.9);
    const plankAccentMat = flatMat(0xbd8958, 0.9);
    const whitePoleMat = flatMat(0xfaf8f2, 0.55);
    const coralSailMat = flatMat(0xff8570, 0.72);
    const turqSailMat = flatMat(0x22d3ee, 0.68);
    const sandCoveMat = flatMat(0xf4d58d, 0.94);

    // Warm sandstone coastal promenade cross-paths & central marina plaza
    const pathNS = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.045, 61.2), sandstoneMat);
    pathNS.position.set(cx, 0.025, cz);
    pathNS.receiveShadow = true;
    parkGroundGroup.add(pathNS);

    const pathEW = new THREE.Mesh(new THREE.BoxGeometry(61.2, 0.045, 3.8), sandstoneMat);
    pathEW.position.set(cx, 0.025, cz);
    pathEW.receiveShadow = true;
    parkGroundGroup.add(pathEW);

    const plazaOuter = new THREE.Mesh(
      new THREE.CylinderGeometry(9.6, 9.8, 0.05, 18),
      sandstoneBorderMat
    );
    plazaOuter.position.set(cx, 0.028, cz);
    plazaOuter.receiveShadow = true;
    parkGroundGroup.add(plazaOuter);

    const plazaInner = new THREE.Mesh(
      new THREE.CylinderGeometry(8.5, 8.6, 0.06, 18),
      sandstoneMat
    );
    plazaInner.position.set(cx, 0.034, cz);
    plazaInner.receiveShadow = true;
    parkGroundGroup.add(plazaInner);

    // Helper: creates a closed FrontSide triangular coastal shade sail (batches cleanly via mergeStaticChildren!)
    const makeTriangleSailGeo = (p0: [number, number], p1: [number, number], p2: [number, number]) => {
      const shape = new THREE.Shape();
      shape.moveTo(p0[0], -p0[1]);
      shape.lineTo(p1[0], -p1[1]);
      shape.lineTo(p2[0], -p2[1]);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: false });
      geo.rotateX(-Math.PI / 2);
      return geo;
    };

    // --- Central Coastal Shade-Sail Pavilion at (-38, -38) ---
    const centralDeck = new THREE.Mesh(
      new THREE.CylinderGeometry(5.2, 5.5, 0.24, 10),
      deckWoodMat
    );
    centralDeck.position.set(cx, 0.12, cz);
    centralDeck.receiveShadow = true;
    parkGroundGroup.add(centralDeck);

    // Central low sandstone planter core with static collider
    const centerPlanter = new THREE.Mesh(
      new THREE.CylinderGeometry(1.45, 1.55, 0.52, 8),
      sandstoneBorderMat
    );
    centerPlanter.position.set(cx, 0.44, cz);
    centerPlanter.castShadow = true;
    centerPlanter.receiveShadow = true;
    parkCastersGroup.add(centerPlanter);
    addStaticBox(world, cx, 2.6, cz, 1.35, 2.6, 1.35);

    const centerPalm = createPalmTree(0.86, 0.8);
    centerPalm.position.set(cx, 0.62, cz);
    parkCastersGroup.add(centerPalm);

    // 4 crisp white tilted masts supporting overlapping coral & turquoise triangular shade sails!
    const mastCoords: [number, number, number, number][] = [
      [-4.6, -4.6, 4.4, -0.14],
      [4.6, -4.6, 3.85, 0.14],
      [4.6, 4.6, 4.4, 0.14],
      [-4.6, 4.6, 3.85, -0.14],
    ];
    for (const [mx, mz, mh, tilt] of mastCoords) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, mh, 7), whitePoleMat);
      pole.position.set(cx + mx, mh / 2, cz + mz);
      pole.rotation.z = tilt;
      pole.castShadow = true;
      parkCastersGroup.add(pole);

      const baseCollar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.28, 0.28, 7),
        sandstoneBorderMat
      );
      baseCollar.position.set(cx + mx, 0.24, cz + mz);
      parkCastersGroup.add(baseCollar);
    }

    const sailA = new THREE.Mesh(
      makeTriangleSailGeo([-4.5, -4.5], [4.5, -4.5], [-4.5, 4.5]),
      coralSailMat
    );
    sailA.position.set(cx, 4.05, cz);
    sailA.rotation.x = 0.08;
    sailA.rotation.z = -0.06;
    sailA.castShadow = true;
    parkCastersGroup.add(sailA);

    const sailB = new THREE.Mesh(
      makeTriangleSailGeo([4.5, 4.5], [4.5, -4.5], [-4.5, 4.5]),
      turqSailMat
    );
    sailB.position.set(cx, 3.85, cz);
    sailB.rotation.x = -0.07;
    sailB.rotation.z = 0.06;
    sailB.castShadow = true;
    parkCastersGroup.add(sailB);

    // --- Two Sandstone Picnic Decks with Pastel Coral & Turquoise Triangular Shade Sails ---
    const picnicDecks: [number, number, THREE.MeshStandardMaterial, number][] = [
      [-53, -52, coralSailMat, 0.2],
      [-53, -23, turqSailMat, -0.35],
    ];
    for (const [px, pz, sailMat, yaw] of picnicDecks) {
      const pDeck = new THREE.Group();
      pDeck.position.set(px, 0, pz);
      pDeck.rotation.y = yaw;

      const border = new THREE.Mesh(new THREE.BoxGeometry(9.0, 0.14, 7.6), sandstoneBorderMat);
      border.position.set(px, 0.07, pz);
      border.rotation.y = yaw;
      border.receiveShadow = true;
      parkGroundGroup.add(border);

      const slab = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.16, 6.8), sandstoneMat);
      slab.position.set(px, 0.09, pz);
      slab.rotation.y = yaw;
      slab.receiveShadow = true;
      parkGroundGroup.add(slab);

      // 3 crisp white poles + triangular shade sail overhead
      const pPts: [number, number, number][] = [
        [-3.6, 3.6, -2.8],
        [3.6, 3.3, -2.6],
        [0, 3.85, 3.0],
      ];
      for (const [sx, sh, sz] of pPts) {
        const pPole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, sh, 6), whitePoleMat);
        pPole.position.set(sx, sh / 2 + 0.1, sz);
        pPole.castShadow = true;
        pDeck.add(pPole);
      }

      const triSail = new THREE.Mesh(
        makeTriangleSailGeo([-3.55, -2.75], [3.55, -2.55], [0, 2.95]),
        sailMat
      );
      triSail.position.set(0, 3.55, 0);
      triSail.rotation.x = 0.07;
      triSail.castShadow = true;
      pDeck.add(triSail);

      // Timber picnic table & two benches beneath the shade sail
      const tableTop = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.12, 1.15), deckWoodMat);
      tableTop.position.set(0, 0.88, 0);
      tableTop.castShadow = true;
      pDeck.add(tableTop);
      for (const lx of [-1.05, 1.05]) {
        const tLeg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.78, 0.95), railWoodMat);
        tLeg.position.set(lx, 0.48, 0);
        pDeck.add(tLeg);
      }
      for (const bz of [-0.95, 0.95]) {
        const pBench = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.1, 0.45), deckWoodMat);
        pBench.position.set(0, 0.56, bz);
        pBench.castShadow = true;
        pDeck.add(pBench);
      }

      parkCastersGroup.add(pDeck);
    }

    // --- Crystal-Turquoise Bayside Lagoon at exact (-22, 0, -21) matching pondZone! ---
    const lagoonGroup = new THREE.Group();
    lagoonGroup.position.set(-22, 0, -21);

    // Sunlit sandy cove beach ring around the lagoon
    const coveRim = new THREE.Mesh(
      new THREE.CylinderGeometry(8.5, 8.9, 0.12, 20),
      sandCoveMat
    );
    coveRim.scale.set(1.16, 1, 0.9);
    coveRim.position.y = 0.04;
    coveRim.receiveShadow = true;
    lagoonGroup.add(coveRim);

    const sandstoneRim = new THREE.Mesh(
      new THREE.CylinderGeometry(7.55, 7.85, 0.15, 20),
      sandstoneMat
    );
    sandstoneRim.scale.set(1.15, 1, 0.88);
    sandstoneRim.position.y = 0.06;
    sandstoneRim.receiveShadow = true;
    lagoonGroup.add(sandstoneRim);

    // Bright crystal-turquoise animated lagoon water (0x22d3ee)
    const waterTex = getWaterRippleTexture(2.6, 2.6);
    const lagoonWaterMat = new THREE.MeshStandardMaterial({
      color: waterTex ? 0x56f0ff : 0x22d3ee,
      map: waterTex,
      emissive: 0x06b6d4,
      emissiveIntensity: 0.24,
      roughness: 0.16,
      metalness: 0.14,
    });
    const lagoonWater = new THREE.Mesh(
      new THREE.CylinderGeometry(6.85, 6.85, 0.12, 22),
      lagoonWaterMat
    );
    lagoonWater.scale.set(1.15, 1, 0.88);
    lagoonWater.position.y = 0.095;
    lagoonWater.receiveShadow = true;
    lagoonWater.userData.noMerge = true;
    if (waterTex) {
      lagoonWater.onBeforeRender = () => {
        const t = performance.now() * 0.0002;
        waterTex.offset.set(t, Math.sin(t * 2.2) * 0.12 + t * 0.45);
      };
    }
    lagoonGroup.add(lagoonWater);

    // Warm Timber Marina Boardwalk wrapping the West & North lagoon shores
    const bwWest = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.18, 14.8), deckWoodMat);
    bwWest.position.set(-9.4, 0.11, 0);
    bwWest.receiveShadow = true;
    lagoonGroup.add(bwWest);

    const bwNorth = new THREE.Mesh(new THREE.BoxGeometry(17.8, 0.18, 3.0), deckWoodMat);
    bwNorth.position.set(-2.1, 0.11, -7.2);
    bwNorth.receiveShadow = true;
    lagoonGroup.add(bwNorth);

    // Subtle timber boardwalk plank accents
    for (let pz = -6.5; pz <= 6.5; pz += 2.6) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.03, 0.35), plankAccentMat);
      slat.position.set(-9.4, 0.205, pz);
      lagoonGroup.add(slat);
    }
    for (let px = -9.5; px <= 5.5; px += 2.5) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.03, 2.8), plankAccentMat);
      slat.position.set(px, 0.205, -7.2);
      lagoonGroup.add(slat);
    }

    // Charming small wooden Jetty Pier extending into West lagoon edge (leaves center open for ducks!)
    const jettyDeck = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.16, 2.1), deckWoodMat);
    jettyDeck.position.set(-6.2, 0.22, 0);
    jettyDeck.receiveShadow = true;
    lagoonGroup.add(jettyDeck);

    for (const jx of [-7.8, -6.1, -4.4]) {
      for (const jz of [-0.92, 0.92]) {
        const piling = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.12, 0.72, 6),
          railWoodMat
        );
        piling.position.set(jx, 0.32, jz);
        lagoonGroup.add(piling);

        const cap = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.12, 0.1, 6),
          whitePoleMat
        );
        cap.position.set(jx, 0.69, jz);
        lagoonGroup.add(cap);
      }
    }

    // --- 2 Cute Low-Poly Moored White/Coral Sailboats/Dinghies beside the Jetty ---
    // Placed inside lagoonGroup (which merges into staticGroundGroup with castShadow = false!)
    const hullWhiteMat = flatMat(0xfaf8f2, 0.72);
    const hullCoralMat = flatMat(0xff7b6b, 0.65);
    const dinghySpecs: [number, number, number, THREE.MeshStandardMaterial, THREE.MeshStandardMaterial][] = [
      [-4.1, 2.5, 0.55, hullCoralMat, hullWhiteMat],
      [-3.9, -2.55, -0.68, turqSailMat, coralSailMat],
    ];
    for (const [dx, dz, rot, stripeMat, sailMat] of dinghySpecs) {
      const boat = new THREE.Group();
      boat.position.set(dx, 0.18, dz);
      boat.rotation.y = rot;

      const hull = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.36, 2.45), hullWhiteMat);
      hull.position.y = 0.12;
      const bow = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.9, 4), hullWhiteMat);
      bow.rotation.x = Math.PI / 2;
      bow.rotation.y = Math.PI / 4;
      bow.scale.set(0.92, 1.0, 0.42);
      bow.position.set(0, 0.15, 1.55);
      const hullStripe = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 2.48), stripeMat);
      hullStripe.position.y = 0.25;
      const seat = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.08, 0.42), deckWoodMat);
      seat.position.set(0, 0.28, -0.15);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 2.65, 6), whitePoleMat);
      mast.position.set(0, 1.45, 0.1);
      const mainSail = new THREE.Mesh(new THREE.ConeGeometry(0.95, 2.15, 3), sailMat);
      mainSail.position.set(0, 1.62, -0.22);
      mainSail.scale.set(0.18, 1.0, 1.0);
      const pennant = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.48), hullCoralMat);
      pennant.position.set(0, 2.74, -0.2);

      boat.add(hull, bow, hullStripe, seat, mast, mainSail, pennant);
      lagoonGroup.add(boat);
    }

    // Surf-Themed Timber Bollards & Upright Pastel Surfboards framing the Lagoon Boardwalk
    const bollardSpots: [number, number][] = [
      [-32.8, -28.0],
      [-32.8, -24.0],
      [-32.8, -17.5],
      [-32.8, -14.0],
      [-28.0, -29.4],
      [-22.0, -29.4],
      [-16.0, -29.4],
    ];
    for (let b = 0; b < bollardSpots.length; b++) {
      const [bx, bz] = bollardSpots[b];
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.15, 0.86, 6),
        railWoodMat
      );
      post.position.set(bx, 0.46, bz);
      post.castShadow = false;
      parkGroundGroup.add(post);

      const band = new THREE.Mesh(
        new THREE.CylinderGeometry(0.145, 0.145, 0.16, 6),
        b % 2 === 0 ? turqSailMat : coralSailMat
      );
      band.position.set(bx, 0.72, bz);
      parkGroundGroup.add(band);

      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.135, 0.135, 0.09, 6),
        whitePoleMat
      );
      cap.position.set(bx, 0.89, bz);
      parkGroundGroup.add(cap);
    }

    // Trio of colorful upright surfboards at the marina boardwalk welcome corner (-32.4, -27.2)
    const surfColors = [0x22d3ee, 0xff8570, 0xfacc15];
    for (let s = 0; s < 3; s++) {
      const board = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.22, 2.05, 6),
        flatMat(surfColors[s], 0.45)
      );
      board.scale.set(1.0, 1.0, 0.22);
      board.position.set(-33.4 + s * 0.62, 1.02, -29.8);
      board.rotation.z = (s - 1) * 0.14;
      board.rotation.y = 0.25;
      board.castShadow = false;
      parkGroundGroup.add(board);
    }

    // Raised Sandstone Palm Planters framing the Lagoon & Marina Plaza
    const lagoonPlanters: [number, number][] = [
      [-12.5, -28.5],
      [-12.5, -13.0],
      [-31.8, -11.8],
      [-46.5, -31.5],
    ];
    for (const [plx, plz] of lagoonPlanters) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.42, 2.6), sandstoneBorderMat);
      box.position.set(plx, 0.21, plz);
      box.receiveShadow = true;
      parkGroundGroup.add(box);
      const mulch = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.08, 2.1), sandCoveMat);
      mulch.position.set(plx, 0.42, plz);
      parkGroundGroup.add(mulch);
    }

    // Coastal Resort Benches overlooking the Lagoon & Plaza
    const lagoonBenches: [number, number, number][] = [
      [cx - 7.8, cz - 7.8, Math.PI / 4],
      [cx + 7.8, cz - 7.8, -Math.PI / 4],
      [cx - 7.8, cz + 7.8, (Math.PI * 3) / 4],
      [-22, -29.5, 0],
      [-32.2, -16.0, Math.PI / 2],
    ];
    for (const [bx, bz, rot] of lagoonBenches) {
      const bench = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 0.65), deckWoodMat);
      seat.position.y = 0.48;
      seat.castShadow = false;
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.46, 0.1), whitePoleMat);
      back.position.set(0, 0.82, -0.28);
      back.rotation.x = -0.18;
      back.castShadow = false;
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.48, 0.6), whitePoleMat);
      legL.position.set(-0.88, 0.24, 0);
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.48, 0.6), whitePoleMat);
      legR.position.set(0.88, 0.24, 0);
      bench.add(seat, back, legL, legR);
      bench.position.set(bx, 0.03, bz);
      bench.rotation.y = rot;
      parkGroundGroup.add(bench);
    }

    // 16 Destructible Lagoon & Park Trees (14 Coastal Palms + 2 Jacaranda coastal accents!)
    const baysideParkTrees: [number, number, 'palm' | 'jacaranda'][] = [
      [-62, -62, 'palm'],
      [-45, -62, 'palm'],
      [-28, -61, 'palm'],
      [-15, -61, 'palm'],
      [-13, -49, 'jacaranda'],
      [-26, -49, 'palm'],
      [-62, -42, 'palm'],
      [-44, -47, 'palm'],
      [-63, -29, 'palm'],
      [-62, -14, 'palm'],
      [-46, -13, 'jacaranda'],
      [-31.8, -11.8, 'palm'],
      [-12.5, -28.5, 'palm'],
      [-12.5, -13.0, 'palm'],
      [-46.5, -31.5, 'palm'],
      [-22, -46, 'palm'],
    ];
    for (let i = 0; i < baysideParkTrees.length; i++) {
      const [tx, tz, variant] = baysideParkTrees[i];
      destructibleSpawns.push({
        kind: 'tree',
        x: tx,
        z: tz,
        yaw: (i * 1.37) % (Math.PI * 2),
        treeVariant: variant,
      });
    }

    parkGroundGroup.add(lagoonGroup);
    staticGroundGroup.add(parkGroundGroup);
    staticCastersGroup.add(parkCastersGroup);
    return;
  }

  if (isAlpine) {
    // =========================================================================
    // MT. SNOWY ALPINE WINTER PARK & NW FROZEN SKATING RINK (at (-22, 0, -21)!)
    // =========================================================================
    const snowGroundMat = flatMat(0xeef6ff, 0.88);
    const snowPathMat = flatMat(0xdbe6f0, 0.9);
    const stoneMat = flatMat(0x64748b, 0.9);
    const timberMat = flatMat(0x6b4423, 0.88, 0.02, {
    map: getHouseWallTexture('timber_log', 4, 2) ?? undefined,
  });
    const darkTimberMat = flatMat(0x452b1a, 0.9);
    const snowCapMat = flatMat(0xf8fafc, 0.78);
    const roofRedMat = flatMat(0x9b2226, 0.78);
    const rinkRedMat = flatMat(0xdc2626, 0.65);

    const parkSnow = new THREE.Mesh(new THREE.BoxGeometry(61.2, 0.04, 61.2), snowGroundMat);
    parkSnow.position.set(cx, 0.015, cz);
    parkSnow.receiveShadow = true;
    parkGroundGroup.add(parkSnow);

    // Cleared frosted stone park footpaths & central plaza
    const pathNS = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.045, 61.2), snowPathMat);
    pathNS.position.set(cx, 0.025, cz);
    pathNS.receiveShadow = true;
    parkGroundGroup.add(pathNS);

    const pathEW = new THREE.Mesh(new THREE.BoxGeometry(61.2, 0.045, 3.8), snowPathMat);
    pathEW.position.set(cx, 0.025, cz);
    pathEW.receiveShadow = true;
    parkGroundGroup.add(pathEW);

    const plaza = new THREE.Mesh(new THREE.CylinderGeometry(8.6, 8.8, 0.05, 18), snowPathMat);
    plaza.position.set(cx, 0.03, cz);
    plaza.receiveShadow = true;
    parkGroundGroup.add(plaza);

    // Cozy Alpine Timber Warming Pavilion Gazebo at (-38, 0, -38) with snow-capped roof & glowing hearth!
    const gazebo = new THREE.Group();
    gazebo.position.set(cx, 0, cz);
    const deck = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.7, 0.44, 8), darkTimberMat);
    deck.position.y = 0.22;
    deck.castShadow = true;
    deck.receiveShadow = true;
    gazebo.add(deck);

    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.2, 0.24), timberMat);
      post.position.set(Math.cos(a) * 3.55, 2.0, Math.sin(a) * 3.55);
      post.castShadow = true;
      gazebo.add(post);
    }

    const roof = new THREE.Mesh(new THREE.ConeGeometry(5.1, 2.7, 8), roofRedMat);
    roof.position.y = 4.75;
    roof.castShadow = true;
    gazebo.add(roof);

    const roofSnow = new THREE.Mesh(new THREE.ConeGeometry(4.85, 2.2, 8), snowCapMat);
    roofSnow.position.y = 5.15;
    roofSnow.castShadow = true;
    gazebo.add(roofSnow);

    // Glowing stone warming firepit right in the center of the pavilion
    const hearth = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.3, 0.65, 8), stoneMat);
    hearth.position.y = 0.72;
    gazebo.add(hearth);
    const embers = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.68, 0),
      new THREE.MeshStandardMaterial({
        color: 0xff922b,
        emissive: 0xf97316,
        emissiveIntensity: 1.5,
        roughness: 0.4,
        flatShading: true,
      })
    );
    embers.position.y = 1.15;
    gazebo.add(embers);
    parkCastersGroup.add(gazebo);
    addStaticBox(world, cx, 2.1, cz, 3.5, 2.1, 3.5);

    // --- NW Frozen Skating Rink at exact (-22, 0, -21) matching pondZone (solid glassy ice!) ---
    const rinkGroup = new THREE.Group();
    rinkGroup.position.set(-22, 0, -21);

    const snowBankRim = new THREE.Mesh(
      new THREE.CylinderGeometry(8.4, 8.9, 0.14, 22),
      snowCapMat
    );
    snowBankRim.scale.set(1.15, 1, 0.88);
    snowBankRim.position.y = 0.04;
    snowBankRim.receiveShadow = true;
    rinkGroup.add(snowBankRim);

    const iceSheetMat = new THREE.MeshStandardMaterial({
      color: 0xcffafe,
      roughness: 0.08,
      metalness: 0.25,
      transparent: true,
      opacity: 0.84,
      flatShading: false,
    });
    const iceSurface = new THREE.Mesh(new THREE.CylinderGeometry(7.6, 7.6, 0.06, 24), iceSheetMat);
    iceSurface.scale.set(1.15, 1, 0.88);
    iceSurface.position.y = 0.055;
    iceSurface.receiveShadow = true;
    iceSurface.userData.noMerge = true;
    rinkGroup.add(iceSurface);

    // Painted rink center red circle & blue goal lines beneath the ice sheen
    const centerRing = new THREE.Mesh(new THREE.RingGeometry(1.55, 1.75, 24), rinkRedMat);
    centerRing.rotation.x = -Math.PI / 2;
    centerRing.position.y = 0.092;
    rinkGroup.add(centerRing);

    const blueLineMat = flatMat(0x38bdf8, 0.4);
    for (const lx of [-3.4, 3.4]) {
      const bLine = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.014, 10.6), blueLineMat);
      bLine.position.set(lx, 0.09, 0);
      rinkGroup.add(bLine);
    }

    // Low scenic timber dasher boards around the rink rim (with wide gaps so truck slides right in!)
    for (let seg = 0; seg < 12; seg++) {
      if (seg === 0 || seg === 6 || seg === 3 || seg === 9) continue; // Wide open entryways!
      const ang = (seg / 12) * Math.PI * 2;
      const bx = Math.cos(ang) * 8.4;
      const bz = Math.sin(ang) * 6.5;
      const board = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.65, 0.22), snowCapMat);
      board.position.set(bx, 0.34, bz);
      board.rotation.y = -ang + Math.PI / 2;
      board.castShadow = false;
      const redRail = new THREE.Mesh(new THREE.BoxGeometry(2.64, 0.14, 0.26), rinkRedMat);
      redRail.position.set(bx, 0.68, bz);
      redRail.rotation.y = -ang + Math.PI / 2;
      rinkGroup.add(board, redRail);
    }
    parkGroundGroup.add(rinkGroup);

    // Snow-dusted timber park benches
    const benchPositions: [number, number, number][] = [
      [cx - 8.6, cz - 8.6, Math.PI / 4],
      [cx + 8.6, cz - 8.6, -Math.PI / 4],
      [cx - 8.6, cz + 8.6, (Math.PI * 3) / 4],
      [cx + 8.6, cz + 8.6, -(Math.PI * 3) / 4],
      [-33.5, -21, Math.PI / 2],
      [-22, -31.5, 0],
    ];
    for (const [bx, bz, rot] of benchPositions) {
      const bench = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.14, 0.65), timberMat);
      seat.position.y = 0.48;
      seat.castShadow = false;
      const seatSnow = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.06, 0.52), snowCapMat);
      seatSnow.position.y = 0.57;
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.48, 0.12), darkTimberMat);
      back.position.set(0, 0.82, -0.28);
      back.rotation.x = -0.18;
      back.castShadow = false;
      bench.add(seat, seatSnow, back);
      bench.position.set(bx, 0.03, bz);
      bench.rotation.y = rot;
      parkGroundGroup.add(bench);
    }

    // Evergreen snow-dusted Alpine pine trees across the winter park!
    const alpineParkTrees: [number, number][] = [
      [-61, -61],
      [-51, -56],
      [-46, -63],
      [-28, -60],
      [-16, -61],
      [-14, -49],
      [-25, -49],
      [-60, -47],
      [-50, -45],
      [-62, -26],
      [-51, -24],
      [-60, -14],
      [-48, -14],
      [-13, -33],
      [-12, -13],
      [-33, -12],
    ];
    for (let i = 0; i < alpineParkTrees.length; i++) {
      const [tx, tz] = alpineParkTrees[i];
      destructibleSpawns.push({
        kind: 'tree',
        x: tx,
        z: tz,
        yaw: (i * 1.37) % (Math.PI * 2),
        treeVariant: 'pine',
      });
    }

    staticGroundGroup.add(parkGroundGroup);
    staticCastersGroup.add(parkCastersGroup);
    return;
  }

  // Lush manicured park lawn with mowed grass texture
  const parkGrassTex = getLawnGrassTexture(5, 5);
  const lawn = new THREE.Mesh(
    new THREE.BoxGeometry(61.2, 0.04, 61.2),
    parkGrassTex
      ? new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: parkGrassTex,
          roughness: 0.92,
          metalness: 0.02,
        })
      : flatMat(0x69c752, 0.92)
  );
  lawn.position.set(cx, 0.015, cz);
  lawn.receiveShadow = true;
  lawn.userData.noMerge = true;
  parkGroundGroup.add(lawn);

  // Gravel park footpaths forming a cross + circular central plaza
  const pathMat = flatMat(0xe5cfa8, 0.95);
  const pathNS = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.045, 61.2), pathMat);
  pathNS.position.set(cx, 0.025, cz);
  pathNS.receiveShadow = true;
  parkGroundGroup.add(pathNS);

  const pathEW = new THREE.Mesh(new THREE.BoxGeometry(61.2, 0.045, 3.6), pathMat);
  pathEW.position.set(cx, 0.025, cz);
  pathEW.receiveShadow = true;
  parkGroundGroup.add(pathEW);

  const plaza = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 8.4, 0.05, 18), pathMat);
  plaza.position.set(cx, 0.03, cz);
  plaza.receiveShadow = true;
  parkGroundGroup.add(plaza);

  // Charming Gazebo / Rotunda at (-38, 0, -38)
  const gazebo = new THREE.Group();
  gazebo.position.set(cx, 0, cz);
  const deck = new THREE.Mesh(
    new THREE.CylinderGeometry(4.2, 4.5, 0.44, 8),
    flatMat(0xc49a6c, 0.9)
  );
  deck.position.y = 0.22;
  deck.castShadow = true;
  deck.receiveShadow = true;
  gazebo.add(deck);

  const postMat = flatMat(0xf4efe6, 0.85);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 3.1, 6), postMat);
    post.position.set(Math.cos(a) * 3.55, 1.95, Math.sin(a) * 3.55);
    post.castShadow = true;
    gazebo.add(post);
  }

  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(4.9, 2.3, 8),
    flatMat(0x3b8ea5, 0.78)
  );
  roof.position.y = 4.6;
  roof.castShadow = true;
  gazebo.add(roof);

  const finial = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.38, 0),
    flatMat(0xf9c74f, 0.4, 0.3)
  );
  finial.position.y = 5.9;
  gazebo.add(finial);
  parkCastersGroup.add(gazebo);
  addStaticBox(world, cx, 2.1, cz, 3.5, 2.1, 3.5);

  // Duck Pond in SE quadrant of park at (-22, 0, -21)
  const pondGroup = new THREE.Group();
  pondGroup.position.set(-22, 0, -21);
  const rim = new THREE.Mesh(
    new THREE.CylinderGeometry(7.6, 8.0, 0.14, 16),
    flatMat(0xd9ccb2, 0.95)
  );
  rim.scale.set(1.15, 1, 0.88);
  rim.position.y = 0.05;
  rim.receiveShadow = true;
  pondGroup.add(rim);

  const waterTex = getWaterRippleTexture(2.4, 2.4);
  const waterMat = new THREE.MeshStandardMaterial({
    color: waterTex ? 0xffffff : 0x48cae4,
    map: waterTex,
    roughness: 0.22,
    metalness: 0.16,
  });
  const water = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 6.8, 0.12, 20), waterMat);
  water.scale.set(1.15, 1, 0.88);
  water.position.y = 0.08;
  water.receiveShadow = true;
  water.userData.noMerge = true;
  if (waterTex) {
    water.onBeforeRender = () => {
      const t = performance.now() * 0.00018;
      waterTex.offset.set(t, Math.sin(t * 2.2) * 0.12 + t * 0.45);
    };
  }
  pondGroup.add(water);

  // Lily pads (live fleeing grabbable ducks are spawned by SuburbanSpecialsManager!)
  const padMat = flatMat(0x40916c, 0.8);
  const padOffsets: [number, number][] = [
    [-2.8, -1.4],
    [2.0, 2.4],
    [3.5, -2.0],
    [-1.4, 2.8],
    [0.5, -2.9],
  ];
  for (const [px, pz] of padOffsets) {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.58, 0.05, 7), padMat);
    pad.position.set(px, 0.16, pz);
    pondGroup.add(pad);
  }
  parkGroundGroup.add(pondGroup);

  // Decorative Park Benches
  const benchPositions: [number, number, number][] = [
    [cx - 8.6, cz - 8.6, Math.PI / 4],
    [cx + 8.6, cz - 8.6, -Math.PI / 4],
    [cx - 8.6, cz + 8.6, (Math.PI * 3) / 4],
    [cx + 8.6, cz + 8.6, -(Math.PI * 3) / 4],
    [-33.5, -21, Math.PI / 2],
    [-22, -31.5, 0],
  ];
  const woodMat = flatMat(0xa66e46, 0.88);
  const ironMat = flatMat(0x2f353b, 0.6, 0.35);
  for (const [bx, bz, rot] of benchPositions) {
    const bench = new THREE.Group();
    const seat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.12, 0.65), woodMat);
    seat.position.y = 0.48;
    seat.castShadow = false;
    const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.48, 0.1), woodMat);
    back.position.set(0, 0.82, -0.28);
    back.rotation.x = -0.18;
    back.castShadow = false;
    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.48, 0.6), ironMat);
    legL.position.set(-0.88, 0.24, 0);
    const legR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.48, 0.6), ironMat);
    legR.position.set(0.88, 0.24, 0);
    bench.add(seat, back, legL, legR);
    bench.position.set(bx, 0.03, bz);
    bench.rotation.y = rot;
    parkGroundGroup.add(bench);
  }

  // Lots of destructible park trees (spawned by DestructiblesManager!)
  const parkTrees: [number, number, 'deciduous' | 'pine' | 'jacaranda'][] = [
    [-61, -61, 'pine'],
    [-51, -56, 'deciduous'],
    [-46, -63, 'jacaranda'],
    [-28, -60, 'deciduous'],
    [-16, -61, 'pine'],
    [-14, -49, 'jacaranda'],
    [-25, -49, 'deciduous'],
    [-60, -47, 'jacaranda'],
    [-50, -45, 'pine'],
    [-62, -26, 'deciduous'],
    [-51, -24, 'jacaranda'],
    [-60, -14, 'pine'],
    [-48, -14, 'deciduous'],
    [-13, -33, 'deciduous'],
    [-12, -13, 'jacaranda'],
    [-33, -12, 'pine'],
  ];
  for (let i = 0; i < parkTrees.length; i++) {
    const [tx, tz, variant] = parkTrees[i];
    destructibleSpawns.push({
      kind: 'tree',
      x: tx,
      z: tz,
      yaw: (i * 1.37) % (Math.PI * 2),
      treeVariant: variant,
    });
  }

  staticGroundGroup.add(parkGroundGroup);
  staticCastersGroup.add(parkCastersGroup);
}

function createCornerShopPlazaBlock(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[],
  isBayside = false,
  isAlpine = false,
  isArea51 = false
): TipZoneInfo {
  // SW Block: x in [-70, -6], z in [+6, +70], center (-38, +38)
  const plazaGroundGroup = new THREE.Group();
  const plazaCastersGroup = new THREE.Group();
  const cx = -38;
  const cz = 38;

  // Paved plaza base slab (sunlit sandstone resort plaza in Bayside, frosted alpine slate in Alpine, military concrete in Area 51!)
  const pavingMat = flatMat(
    isArea51 ? 0x8a8579 : isAlpine ? 0xdbe6f0 : isBayside ? 0xe9d8b4 : 0xc4c9d1,
    0.92
  );
  const plazaSlab = new THREE.Mesh(new THREE.BoxGeometry(61.2, 0.04, 61.2), pavingMat);
  plazaSlab.position.set(cx, 0.015, cz);
  plazaSlab.receiveShadow = true;
  plazaGroundGroup.add(plazaSlab);

  if (isBayside) {
    // Warm sandstone accent border framing the coastal resort plaza
    const sandBorder = new THREE.Mesh(
      new THREE.BoxGeometry(58.4, 0.044, 58.4),
      flatMat(0xdcc59b, 0.92)
    );
    sandBorder.position.set(cx, 0.017, cz);
    sandBorder.receiveShadow = true;
    plazaGroundGroup.add(sandBorder);

    const innerSandstone = new THREE.Mesh(
      new THREE.BoxGeometry(55.2, 0.046, 55.2),
      flatMat(0xe9d8b4, 0.92)
    );
    innerSandstone.position.set(cx, 0.019, cz);
    innerSandstone.receiveShadow = true;
    plazaGroundGroup.add(innerSandstone);
  }

  // Darker asphalt parking bay lot in front of shops (x in -58..-18, z in 25..44)
  const lotMat = flatMat(isAlpine ? 0x3e4b59 : isBayside ? 0x4e5863 : 0x525862, 0.9);
  const parkingLot = new THREE.Mesh(new THREE.BoxGeometry(42, 0.045, 20), lotMat);
  parkingLot.position.set(-38, 0.022, 34.5);
  parkingLot.receiveShadow = true;
  plazaGroundGroup.add(parkingLot);

  // Entry aprons connecting parking lot to West Ave (-70) and Central Ave (-6)
  const westApron = new THREE.Mesh(new THREE.BoxGeometry(12, 0.045, 8.5), lotMat);
  westApron.position.set(-64, 0.022, 38);
  westApron.receiveShadow = true;
  plazaGroundGroup.add(westApron);

  const eastApron = new THREE.Mesh(new THREE.BoxGeometry(12, 0.045, 8.5), lotMat);
  eastApron.position.set(-12, 0.022, 38);
  eastApron.receiveShadow = true;
  plazaGroundGroup.add(eastApron);

  // Painted white parking stall lines (left/west of Servo pull-up bay & fuel forecourt)
  const lineMat = flatMat(0xf4f6f8, 0.8);
  for (let px = -52; px <= -32; px += 4.0) {
    const stallLine = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 5.2), lineMat);
    stallLine.position.set(px, 0.046, 32.5);
    plazaGroundGroup.add(stallLine);
  }

  // --- Corner Shops Strip (3 colorful storefronts at z = 17, facing South +Z) ---
  const shops: {
    x: number;
    w: number;
    h: number;
    wall: number;
    awning: number;
    awningAccent?: number;
    name: string;
    signBg: string;
    signFg: string;
  }[] = isArea51
    ? [
        {
          x: -50,
          w: 11.2,
          h: 5.2,
          wall: 0x6b705c,
          awning: 0x3b4248,
          name: 'BASE COMMISSARY',
          signBg: '#1b1f22',
          signFg: '#facc15',
        },
        {
          x: -38,
          w: 12.2,
          h: 5.8,
          wall: 0x8c8266,
          awning: 0x464e44,
          name: 'MOTOR SUPPLY',
          signBg: '#1b1f22',
          signFg: '#fde047',
        },
        {
          x: -26,
          w: 11.2,
          h: 5.0,
          wall: 0x5e686d,
          awning: 0xeab308,
          awningAccent: 0x262b30,
          name: 'AREA 51 PX & FUEL DEPOT',
          signBg: '#181e19',
          signFg: '#38ff8c',
        },
      ]
    : isAlpine
    ? [
        {
          x: -50,
          w: 11.2,
          h: 5.2,
          wall: 0x6b4423,
          awning: 0x9b2226,
          name: 'ALPINE SKI HIRE',
          signBg: '#1e293b',
          signFg: '#f8fafc',
        },
        {
          x: -38,
          w: 12.2,
          h: 5.8,
          wall: 0x7c5130,
          awning: 0x1b4332,
          name: 'SNOWY BAKERY',
          signBg: '#1e293b',
          signFg: '#fde68a',
        },
        {
          x: -26,
          w: 11.2,
          h: 5.0,
          wall: 0x5c3d2e,
          awning: 0xd97706,
          awningAccent: 0xf8fafc,
          name: 'SNOWY PEAK FUEL & HOT CHOC',
          signBg: '#2b1b12',
          signFg: '#fde68a',
        },
      ]
    : isBayside
    ? [
        {
          x: -50,
          w: 11.2,
          h: 5.2,
          wall: 0xfaf8f2,
          awning: 0xff7b6b,
          name: 'COASTAL MART',
          signBg: '#0e7490',
          signFg: '#fff8e7',
        },
        {
          x: -38,
          w: 12.2,
          h: 5.8,
          wall: 0xf5e5c0,
          awning: 0x2a9d8f,
          name: 'BAYSIDE BAKERY',
          signBg: '#0f766e',
          signFg: '#fef08a',
        },
        {
          x: -26,
          w: 11.2,
          h: 5.0,
          wall: 0xd8effc,
          awning: 0x22d3ee,
          awningAccent: 0xff7b6b,
          name: 'BAYSIDE SURF & FUEL',
          signBg: '#0c4a6e',
          signFg: '#67e8f9',
        },
      ]
    : [
        {
          x: -50,
          w: 11.2,
          h: 5.2,
          wall: 0xffe5b4,
          awning: 0xe63946,
          name: 'BIN MART',
          signBg: '#1d2430',
          signFg: '#ffd166',
        },
        {
          x: -38,
          w: 12.2,
          h: 5.8,
          wall: 0xd8f3dc,
          awning: 0x2a9d8f,
          name: 'SUNNY CAFE',
          signBg: '#1d2430',
          signFg: '#ffd166',
        },
        {
          x: -26,
          w: 11.2,
          h: 5.0,
          wall: 0xdbe9ff,
          awning: 0xf4a261,
          name: 'SUBURB SERVO',
          signBg: '#1d2430',
          signFg: '#ffd166',
        },
      ];

  const glassMat = flatMat(0x7cc6fe, 0.2, 0.2);
  const trimMat = flatMat(0xf8f9fa, 0.84);
  const shopWallTex = isAlpine
    ? getHouseWallTexture('timber_log', 3, 1.5)
    : getCommercialWallTexture(3, 1.5);
  const roofCapMat = flatMat(isBayside ? 0x1e88a8 : 0x525963, 0.84, 0.08, {
    map: getRoofTexture('corrugated', 3, 2) ?? undefined,
  });
  const darkMat = flatMat(0x2b2f36, 0.8);

  for (const s of shops) {
    const shop = new THREE.Group();
    shop.position.set(s.x, 0, 17);

    // Main shop block (depth 10m -> front face at z = +5 -> world z = 22)
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(s.w, s.h, 10),
      flatMat(s.wall, 0.88, 0.02, { map: shopWallTex ?? undefined })
    );
    body.position.y = s.h / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    shop.add(body);

    // Parapet trim on roof
    const parapet = new THREE.Mesh(new THREE.BoxGeometry(s.w + 0.3, 0.55, 10.3), trimMat);
    parapet.position.y = s.h + 0.25;
    parapet.castShadow = true;
    shop.add(parapet);

    // Bayside Servo aqua & coral coastal canopy fascia trim!
    if (s.awningAccent !== undefined) {
      const aquaTrim = new THREE.Mesh(
        new THREE.BoxGeometry(s.w + 0.42, 0.22, 10.42),
        flatMat(s.awning, 0.58)
      );
      aquaTrim.position.y = s.h + 0.56;
      shop.add(aquaTrim);

      const coralTrim = new THREE.Mesh(
        new THREE.BoxGeometry(s.w + 0.46, 0.18, 10.46),
        flatMat(s.awningAccent, 0.58)
      );
      coralTrim.position.y = s.h + 0.04;
      shop.add(coralTrim);
    }

    const roofFlat = new THREE.Mesh(
      new THREE.BoxGeometry(s.w - 0.4, isAlpine ? 0.36 : 0.16, 9.4),
      isAlpine ? flatMat(0xf8fafc, 0.8) : roofCapMat
    );
    roofFlat.position.y = s.h + (isAlpine ? 0.42 : 0.1);
    shop.add(roofFlat);

    // Striped angled awning overhang on South front (+Z)
    if (s.awningAccent !== undefined) {
      const stripeCount = 5;
      const stripeW = (s.w - 0.5) / stripeCount;
      for (let st = 0; st < stripeCount; st++) {
        const awStrip = new THREE.Mesh(
          new THREE.BoxGeometry(stripeW - 0.04, 0.22, 2.7),
          flatMat(st % 2 === 0 ? s.awning : s.awningAccent, 0.62)
        );
        awStrip.position.set(-(s.w - 0.5) / 2 + stripeW * (st + 0.5), 3.2, 6.15);
        awStrip.rotation.x = 0.26;
        awStrip.castShadow = true;
        shop.add(awStrip);
      }
    } else {
      const awning = new THREE.Mesh(
        new THREE.BoxGeometry(s.w - 0.5, 0.22, 2.6),
        flatMat(s.awning, 0.65)
      );
      awning.position.set(0, 3.2, 6.1);
      awning.rotation.x = 0.26;
      awning.castShadow = true;
      shop.add(awning);
    }

    // Storefront glass window & door
    const windowMesh = new THREE.Mesh(new THREE.BoxGeometry(s.w * 0.68, 2.2, 0.18), glassMat);
    windowMesh.position.set(-0.8, 1.5, 5.02);
    shop.add(windowMesh);

    const door = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.3, 0.22), darkMat);
    door.position.set(s.w * 0.32, 1.2, 5.02);
    shop.add(door);

    // Painted overhead shop sign
    const signTex = createShopSignTexture(s.name, s.signBg, s.signFg);
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.5, flatShading: true });
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(s.w * 0.84, 1.15, 0.24), [
      darkMat,
      darkMat,
      darkMat,
      darkMat,
      signMat,
      darkMat,
    ]);
    signBoard.position.set(0, s.h - 0.65, 5.15);
    shop.add(signBoard);

    // Rooftop AC unit
    const ac = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 1.4), trimMat);
    ac.position.set(1.5, s.h + 0.55, -1.5);
    ac.castShadow = true;
    shop.add(ac);

    plazaCastersGroup.add(shop);
  }
  // Single clean static collider for the 3 attached shops (x in -55.6..-20.4, z in 12..22)
  addStaticBox(world, -38, 2.9, 17, 17.6, 2.9, 5.1);

  // Decorative bollards along storefront sidewalk (leaving Servo bay clear!)
  const bollardMat = flatMat(isBayside ? 0xfaf8f2 : 0xf9c74f, 0.55);
  const bollardBandMat = isBayside ? flatMat(0x22d3ee, 0.55) : darkMat;
  for (let bx = -53; bx <= -29; bx += 6) {
    const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.95, 7), bollardMat);
    bollard.position.set(bx, 0.48, 24.4);
    bollard.castShadow = false;
    plazaGroundGroup.add(bollard);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.2, 7), bollardBandMat);
    band.position.set(bx, 0.72, 24.4);
    plazaGroundGroup.add(band);
  }

  // --- Suburb Servo / Bayside Surf & Fuel Pull-Up / Walk-Up Counter Bay ---
  const servoZone: TipZoneInfo = {
    center: new THREE.Vector3(-23.5, 0, 29.2),
    radius: 6.5,
  };

  const servoOuterRingMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
  });
  const servoOuterRing = new THREE.Mesh(
    new THREE.RingGeometry(3.45, 4.15, 36),
    servoOuterRingMat
  );
  servoOuterRing.rotation.x = -Math.PI / 2;
  servoOuterRing.position.set(servoZone.center.x, 0.072, servoZone.center.z);
  servoOuterRing.userData.noMerge = true;

  const servoInnerRingMat = new THREE.MeshBasicMaterial({
    color: isBayside ? 0xff7b6b : 0xfacc15,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
  });
  const servoInnerRing = new THREE.Mesh(
    new THREE.RingGeometry(2.8, 3.32, 36),
    servoInnerRingMat
  );
  servoInnerRing.rotation.x = -Math.PI / 2;
  servoInnerRing.position.set(servoZone.center.x, 0.07, servoZone.center.z);
  servoInnerRing.userData.noMerge = true;

  servoOuterRing.onBeforeRender = () => {
    const t = performance.now() * 0.0045;
    const pulse = 0.94 + Math.sin(t) * 0.07;
    servoOuterRing.scale.set(pulse, pulse, 1);
    servoInnerRing.scale.set(pulse, pulse, 1);
    const wave = Math.sin(t) * 0.5 + 0.5;
    servoOuterRingMat.opacity = 0.48 + wave * 0.44;
    servoInnerRingMat.opacity = 0.48 + (1 - wave) * 0.44;
  };
  plazaGroundGroup.add(servoOuterRing, servoInnerRing);

  const servoPad = new THREE.Mesh(
    new THREE.CircleGeometry(2.75, 32),
    new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
    })
  );
  servoPad.rotation.x = -Math.PI / 2;
  servoPad.position.set(servoZone.center.x, 0.062, servoZone.center.z);
  plazaGroundGroup.add(servoPad);

  // Small "PIE & ICED COFFEE $15" counter board tucked cleanly beside the Servo storefront window
  // (completely clear of the Servo front door at x = -22.42 and its welcome mat!)
  const counterGroup = new THREE.Group();
  counterGroup.position.set(-27.2, 0, 22.8);
  const counterBase = new THREE.Mesh(
    new THREE.BoxGeometry(2.3, 0.95, 0.65),
    flatMat(isBayside ? 0x22d3ee : 0xf4a261, 0.7)
  );
  counterBase.position.y = 0.48;
  counterBase.castShadow = true;
  counterBase.receiveShadow = true;
  counterGroup.add(counterBase);

  const counterTop = new THREE.Mesh(
    new THREE.BoxGeometry(2.45, 0.12, 0.78),
    isBayside ? flatMat(0xff7b6b, 0.68) : trimMat
  );
  counterTop.position.y = 0.98;
  counterGroup.add(counterTop);

  for (const px of [-0.95, 0.95]) {
    const post = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 1.35, 0.1),
      isBayside ? trimMat : darkMat
    );
    post.position.set(px, 1.65, -0.15);
    counterGroup.add(post);
  }

  const servoBoardTex = createServoCounterBoardTexture(isBayside, isAlpine, isArea51);
  const servoBoardFace = new THREE.MeshStandardMaterial({
    map: servoBoardTex,
    roughness: 0.42,
    emissive: 0x164e63,
    emissiveIntensity: 0.35,
    flatShading: true,
  });
  const servoBoard = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.18, 0.14), [
    darkMat,
    darkMat,
    darkMat,
    darkMat,
    servoBoardFace,
    servoBoardFace,
  ]);
  servoBoard.position.set(0, 1.92, -0.12);
  servoBoard.castShadow = false;
  counterGroup.add(servoBoard);
  plazaGroundGroup.add(counterGroup);

  // --- Servo Fuel Forecourt Island (Canopy, Pillars, Raised Pump Island & 3 Destructible Fuel Pumps) ---
  // Positioned cleanly in the south forecourt lane (x = -23.5, z = 40.2) with wide drive-through lanes
  // on both North (between servoZone at z = 29.2 and island at z = 40.2) and South (before basketball court z = 47.1)!
  const fcX = -23.5;
  const fcZ = 40.2;
  const fcAccentPrimary = isArea51
    ? 0xeab308
    : isAlpine
      ? 0xd97706
      : isBayside
        ? 0x22d3ee
        : 0xf4a261;
  const fcAccentSecondary = isArea51
    ? 0x262b30
    : isAlpine
      ? 0xf8fafc
      : isBayside
        ? 0xff7b6b
        : 0xe63946;
  const fcCanopyBodyMat = flatMat(isArea51 ? 0x556052 : isAlpine ? 0x2b2f36 : 0xf8fafc, 0.82, 0.04, {
    map: getCommercialWallTexture(3, 1.2) ?? undefined,
  });
  const fcAccentPrimaryMat = flatMat(fcAccentPrimary, 0.55);
  const fcAccentSecondaryMat = flatMat(fcAccentSecondary, 0.55);
  const fcCurbMat = flatMat(0x94a3b8, 0.88);
  const fcIslandTopMat = flatMat(0xcbd5e1, 0.86);
  const fcPillarMat = flatMat(isAlpine ? 0x475569 : 0xe2e8f0, 0.55, 0.3);
  const fcCanopyLightMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffe8a3,
    emissiveIntensity: 1.25,
    roughness: 0.22,
    flatShading: true,
  });

  // Concrete forecourt pad & painted lane guide stripes underneath canopy
  const fcPad = new THREE.Mesh(
    new THREE.BoxGeometry(14.6, 0.048, 9.8),
    flatMat(isAlpine ? 0x4b5563 : isBayside ? 0x57616d : 0x5c636e, 0.9)
  );
  fcPad.position.set(fcX, 0.024, fcZ);
  fcPad.receiveShadow = true;
  plazaGroundGroup.add(fcPad);

  for (const laneZ of [fcZ - 3.35, fcZ + 3.35]) {
    const laneStripe = new THREE.Mesh(new THREE.BoxGeometry(12.8, 0.018, 0.16), fcAccentPrimaryMat);
    laneStripe.position.set(fcX, 0.052, laneZ);
    plazaGroundGroup.add(laneStripe);
  }

  // Raised concrete pump island (visual low curb so trucks can blast across into fuel pumps without snagging!)
  const islandCurb = new THREE.Mesh(new THREE.BoxGeometry(9.8, 0.16, 1.42), fcCurbMat);
  islandCurb.position.set(fcX, 0.08, fcZ);
  islandCurb.receiveShadow = true;
  plazaGroundGroup.add(islandCurb);

  const islandCap = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.04, 1.16), fcIslandTopMat);
  islandCap.position.set(fcX, 0.17, fcZ);
  islandCap.receiveShadow = true;
  plazaGroundGroup.add(islandCap);

  // Overhead Fuel Canopy Awning (clearance y = 4.66m so the Bin Truck drives right underneath!)
  const canopyGroup = new THREE.Group();
  canopyGroup.position.set(fcX, 0, fcZ);

  const canopyRoof = new THREE.Mesh(new THREE.BoxGeometry(12.6, 0.56, 6.4), fcCanopyBodyMat);
  canopyRoof.position.y = 4.98;
  canopyRoof.castShadow = true;
  canopyRoof.receiveShadow = true;
  canopyGroup.add(canopyRoof);

  const canopyStripeTop = new THREE.Mesh(
    new THREE.BoxGeometry(12.74, 0.18, 6.54),
    fcAccentPrimaryMat
  );
  canopyStripeTop.position.y = 5.14;
  canopyGroup.add(canopyStripeTop);

  const canopyStripeBot = new THREE.Mesh(
    new THREE.BoxGeometry(12.76, 0.14, 6.56),
    fcAccentSecondaryMat
  );
  canopyStripeBot.position.y = 4.84;
  canopyGroup.add(canopyStripeBot);

  if (isAlpine) {
    const canopySnow = new THREE.Mesh(
      new THREE.BoxGeometry(12.5, 0.24, 6.3),
      flatMat(0xf8fafc, 0.8)
    );
    canopySnow.position.y = 5.38;
    canopyGroup.add(canopySnow);
  }

  // Glowing under-canopy fluorescent strip lights
  for (const lx of [-3.4, 0, 3.4]) {
    for (const lz of [-1.85, 1.85]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.08, 0.28), fcCanopyLightMat);
      strip.position.set(lx, 4.67, lz);
      canopyGroup.add(strip);
    }
  }

  // Twin steel canopy support pillars standing cleanly on the outer ends of the concrete island
  for (const px of [-4.25, 4.25]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.36, 4.6, 0.36), fcPillarMat);
    pillar.position.set(px, 2.46, 0);
    pillar.castShadow = true;
    canopyGroup.add(pillar);

    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.88, 0.46), fcAccentSecondaryMat);
    guard.position.set(px, 0.6, 0);
    canopyGroup.add(guard);

    // Compact static collider on each end pillar only (pumps between them have destructible bodies!)
    addStaticBox(world, fcX + px, 2.4, fcZ, 0.24, 2.4, 0.24);
  }

  plazaCastersGroup.add(canopyGroup);

  // Emit 3 Destructible & Explosive Fuel Pump Bowsers along the Servo Forecourt Island!
  const pumpPalette = isArea51
    ? [0x556052, 0xeab308, 0xb91c1c]
    : isAlpine
      ? [0xdc2626, 0xd97706, 0x2563eb]
      : isBayside
        ? [0x22d3ee, 0xff7b6b, 0xfacc15]
        : [0xe63946, 0xf4a261, 0x2a9d8f];
  const pumpOffsetsX = [-2.3, 0, 2.3];
  for (let p = 0; p < pumpOffsetsX.length; p++) {
    destructibleSpawns.push({
      kind: 'fuel_pump',
      x: fcX + pumpOffsetsX[p],
      z: fcZ,
      yaw: 0,
      color: pumpPalette[p % pumpPalette.length],
    });
  }

  // --- Outdoor Basketball Court (SE quadrant of SW block: x in -33..-11, z in 47..65) ---
  const courtX = -22;
  const courtZ = 56;
  const courtFloor = new THREE.Mesh(
    new THREE.BoxGeometry(21, 0.05, 16.5),
    flatMat(isBayside ? 0x06b6d4 : 0x3a86ff, 0.85)
  );
  courtFloor.position.set(courtX, 0.03, courtZ);
  courtFloor.receiveShadow = true;
  plazaGroundGroup.add(courtFloor);

  const courtBorder = new THREE.Mesh(
    new THREE.BoxGeometry(22.4, 0.045, 17.8),
    flatMat(isBayside ? 0xff7b6b : 0xe07a5f, 0.88)
  );
  courtBorder.position.set(courtX, 0.025, courtZ);
  courtBorder.receiveShadow = true;
  plazaGroundGroup.add(courtBorder);

  // Center circle & half-court line
  const centerLine = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.02, 16.2), lineMat);
  centerLine.position.set(courtX, 0.055, courtZ);
  plazaGroundGroup.add(centerLine);

  const centerRing = new THREE.Mesh(new THREE.RingGeometry(2.0, 2.22, 20), lineMat);
  centerRing.rotation.x = -Math.PI / 2;
  centerRing.position.set(courtX, 0.06, courtZ);
  plazaGroundGroup.add(centerRing);

  // Two basketball hoops at West & East ends of court
  const hoopPoleMat = flatMat(isBayside ? 0xf8fafc : 0x3a3f47, 0.6, 0.3);
  const rimMat = flatMat(0xff6b00, 0.5);
  for (const side of [-1, 1]) {
    const hx = courtX + side * 9.8;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 3.6, 6), hoopPoleMat);
    pole.position.set(hx, 1.8, courtZ);
    pole.castShadow = true;
    plazaCastersGroup.add(pole);

    const board = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.25, 1.9), trimMat);
    board.position.set(hx - side * 0.45, 3.35, courtZ);
    board.castShadow = true;
    plazaCastersGroup.add(board);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.045, 6, 12), rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(hx - side * 0.88, 3.05, courtZ);
    plazaCastersGroup.add(rim);
  }

  // --- Mini Skate Plaza Quarter-Pipe & Grind Rail (SW quadrant: x in -63..-39, z in 48..64) ---
  const rampMat = flatMat(isBayside ? 0xdcc59b : 0x94a3b8, 0.82);
  const rampWallMat = flatMat(isBayside ? 0xcab082 : 0x7b889c, 0.86);
  const copingMat = flatMat(isBayside ? 0x22d3ee : 0xfacc15, 0.35, 0.48);
  const skateAccentA = flatMat(isBayside ? 0x06b6d4 : 0xff595e, 0.55);
  const skateAccentB = flatMat(isBayside ? 0xff7b6b : 0x00bbf9, 0.55);
  const skateAccentC = flatMat(0xfacc15, 0.5);

  const skateRampGroup = new THREE.Group();

  // Solid rear deck: x in [-59.5, -50.5], y in [0, 1.35], z in [59.6, 62.6]
  const rampDeck = new THREE.Mesh(new THREE.BoxGeometry(9.0, 1.35, 3.0), rampMat);
  rampDeck.position.set(-55, 0.675, 61.1);
  rampDeck.castShadow = true;
  rampDeck.receiveShadow = true;
  skateRampGroup.add(rampDeck);

  // Downward-sloping front ramp surface: rotation.x = -0.35, flush from coping (y=1.35, z=59.6) down to (y=0.05, z=56.0)
  const rampTilt = -0.35;
  const rampSlabHalfT = 0.11;
  const rampSlab = new THREE.Mesh(new THREE.BoxGeometry(9.0, rampSlabHalfT * 2, 3.84), rampMat);
  rampSlab.position.set(
    -55,
    0.70 - rampSlabHalfT * Math.cos(Math.abs(rampTilt)),
    57.8 + rampSlabHalfT * Math.sin(Math.abs(rampTilt))
  );
  rampSlab.rotation.x = rampTilt;
  rampSlab.castShadow = true;
  rampSlab.receiveShadow = true;
  skateRampGroup.add(rampSlab);

  // Solid inner concrete wedge fill underneath the sloped surface (zero hollow gaps!)
  const rampProfileShape = new THREE.Shape();
  rampProfileShape.moveTo(0, 0);
  rampProfileShape.lineTo(3.6, 0);
  rampProfileShape.lineTo(3.6, 1.33);
  rampProfileShape.lineTo(0, 0.04);
  rampProfileShape.closePath();

  const innerWedgeGeo = new THREE.ExtrudeGeometry(rampProfileShape, {
    depth: 8.5,
    bevelEnabled: false,
  });
  innerWedgeGeo.translate(0, 0, -4.25);
  const innerWedge = new THREE.Mesh(innerWedgeGeo, rampWallMat);
  innerWedge.rotation.y = -Math.PI / 2;
  innerWedge.position.set(-55, 0, 56.0);
  innerWedge.castShadow = true;
  innerWedge.receiveShadow = true;
  skateRampGroup.add(innerWedge);

  // Solid concrete side cheek walls on both left (x = -59.4) & right (x = -50.6) ends spanning slope + deck
  const cheekShape = new THREE.Shape();
  cheekShape.moveTo(0, 0);
  cheekShape.lineTo(6.6, 0);
  cheekShape.lineTo(6.6, 1.42);
  cheekShape.lineTo(3.6, 1.42);
  cheekShape.lineTo(0, 0.12);
  cheekShape.closePath();
  const cheekGeo = new THREE.ExtrudeGeometry(cheekShape, {
    depth: 0.32,
    bevelEnabled: false,
  });
  cheekGeo.translate(0, 0, -0.16);

  for (const side of [-1, 1] as const) {
    const wallX = side < 0 ? -59.4 : -50.6;
    const cheekWall = new THREE.Mesh(cheekGeo, rampWallMat);
    cheekWall.rotation.y = -Math.PI / 2;
    cheekWall.position.set(wallX, 0, 56.0);
    cheekWall.castShadow = true;
    cheekWall.receiveShadow = true;
    skateRampGroup.add(cheekWall);

    // Bright colorful painted skate-park chevron/stripe trim along each outer side wall
    const outerFaceX = wallX + side * 0.18;
    const stripeSpecs: Array<{ y: number; z: number; len: number; h: number; mat: THREE.MeshStandardMaterial; tilt: number }> = [
      { y: 0.42, z: 60.8, len: 3.1, h: 0.18, mat: skateAccentA, tilt: 0 },
      { y: 0.68, z: 60.95, len: 2.8, h: 0.16, mat: skateAccentB, tilt: 0 },
      { y: 0.94, z: 61.1, len: 2.5, h: 0.14, mat: skateAccentC, tilt: 0 },
      // Angled chevron stripes hugging the front ramp slope
      { y: 0.56, z: 58.15, len: 2.6, h: 0.16, mat: skateAccentA, tilt: rampTilt },
      { y: 0.80, z: 58.45, len: 2.2, h: 0.14, mat: skateAccentB, tilt: rampTilt },
      { y: 1.04, z: 58.75, len: 1.8, h: 0.12, mat: skateAccentC, tilt: rampTilt },
    ];
    for (const s of stripeSpecs) {
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, s.h, s.len), s.mat);
      stripe.position.set(outerFaceX, s.y, s.z);
      stripe.rotation.x = s.tilt;
      skateRampGroup.add(stripe);
    }
  }

  // Yellow metal coping bar at top lip (z = 59.6, y = 1.38) + steel bottom entry transition plate (z = 56.0)
  const coping = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 9.16, 8), copingMat);
  coping.rotation.z = Math.PI / 2;
  coping.position.set(-55, 1.38, 59.6);
  coping.castShadow = true;
  skateRampGroup.add(coping);

  const entryPlate = new THREE.Mesh(new THREE.BoxGeometry(8.9, 0.04, 0.42), copingMat);
  entryPlate.position.set(-55, 0.025, 55.98);
  skateRampGroup.add(entryPlate);

  plazaCastersGroup.add(skateRampGroup);

  // Matching physics colliders: solid rear deck + sloped front ramp collider so trucks ride right up cleanly!
  addStaticBox(world, -55, 0.675, 61.1, 4.5, 0.675, 1.5);
  const skateSlopeHalfT = 0.16;
  const skateRampBody = new CANNON.Body({
    mass: 0,
    shape: new CANNON.Box(new CANNON.Vec3(4.5, skateSlopeHalfT, 1.94)),
    position: new CANNON.Vec3(
      -55,
      0.70 - skateSlopeHalfT * Math.cos(Math.abs(rampTilt)),
      57.8 + skateSlopeHalfT * Math.sin(Math.abs(rampTilt))
    ),
    collisionFilterGroup: COLLISION_GROUPS.GROUND,
    collisionFilterMask: -1,
  });
  skateRampBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), rampTilt);
  world.addBody(skateRampBody);

  // Funbox & grind rail
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 7.5), copingMat);
  rail.position.set(-44, 0.65, 55);
  rail.castShadow = false;
  plazaGroundGroup.add(rail);
  for (const rz of [51.8, 58.2]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.65, 0.14), darkMat);
    leg.position.set(-44, 0.32, rz);
    plazaGroundGroup.add(leg);
  }

  // Planter strip & ornamental destructible trees around shop corners
  const planterGrass = flatMat(
    isArea51 ? 0xb87643 : isAlpine ? 0xf1f5f9 : isBayside ? 0xdcc59b : 0x69c752,
    0.92
  );
  const planterMulch = flatMat(0xf4d58d, 0.94);
  const planterSpots: [number, number][] = [
    [-63, 14],
    [-13, 14],
    [-63, 27],
    [-13, 27],
  ];
  for (let i = 0; i < planterSpots.length; i++) {
    const [px, pz] = planterSpots[i];
    const planter = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.28, 4.2), planterGrass);
    planter.position.set(px, 0.14, pz);
    planter.receiveShadow = true;
    plazaGroundGroup.add(planter);

    if (isBayside) {
      const mulch = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.06, 3.5), planterMulch);
      mulch.position.set(px, 0.29, pz);
      plazaGroundGroup.add(mulch);
    }

    destructibleSpawns.push({
      kind: 'tree',
      x: px,
      z: pz,
      yaw: i * 1.1,
      treeVariant: isArea51
        ? 'cactus'
        : isAlpine
          ? 'pine'
          : isBayside
            ? 'palm'
            : i % 2 === 0
              ? 'jacaranda'
              : 'deciduous',
    });
  }

  staticGroundGroup.add(plazaGroundGroup);
  staticCastersGroup.add(plazaCastersGroup);
  return servoZone;
}

function createSchoolCampusBlock(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[],
  isBayside: boolean
): TipZoneInfo {
  // NW Civic Block: x in [-70, -6], z in [-142, -82], center (-38, -112)
  const center = new THREE.Vector3(-38, 0, -86.5);
  const radius = 9.5;

  const schoolGroundGroup = new THREE.Group();
  const schoolCastersGroup = new THREE.Group();
  const cx = -38;

  // Campus lawn base
  const lawn = new THREE.Mesh(
    new THREE.BoxGeometry(61.2, 0.04, 57.2),
    flatMat(isBayside ? 0x8cd66e : 0x6fcb58, 0.92)
  );
  lawn.position.set(cx, 0.012, -112);
  lawn.receiveShadow = true;
  schoolGroundGroup.add(lawn);

  // Paved courtyard & walkway leading from drop-off bay to school entrance
  const courtyardMat = flatMat(0xd6dbe2, 0.9);
  const courtyard = new THREE.Mesh(new THREE.BoxGeometry(30, 0.045, 22), courtyardMat);
  courtyard.position.set(cx, 0.02, -106);
  courtyard.receiveShadow = true;
  schoolGroundGroup.add(courtyard);

  // Wide yellow-striped pull-in bus bay joining North St cleanly (x in -49..-27, z in -94..-81.5)
  const bayAsphalt = new THREE.Mesh(
    new THREE.BoxGeometry(22.0, 0.05, 13.0),
    flatMat(0x4b525c, 0.9)
  );
  bayAsphalt.position.set(cx, 0.022, -88.0);
  bayAsphalt.receiveShadow = true;
  schoolGroundGroup.add(bayAsphalt);

  // Yellow-and-black hazard stripe threshold at bay entry (z = -82.4)
  const hazardTex = createHazardStripeTexture();
  const hazardMat = new THREE.MeshStandardMaterial({
    map: hazardTex,
    roughness: 0.75,
    flatShading: true,
  });
  const entryStripe = new THREE.Mesh(new THREE.PlaneGeometry(20.6, 1.3), hazardMat);
  entryStripe.rotation.x = -Math.PI / 2;
  entryStripe.position.set(cx, 0.056, -82.4);
  schoolGroundGroup.add(entryStripe);

  // Painted yellow zig-zag & "SCHOOL BUS DROP-OFF — STOP & HONK" ground pad
  const bayMarkTex = createBayMarkingTexture(
    'SCHOOL BUS DROP-OFF',
    'STOP & HONK',
    '#facc15',
    '#1e293b',
    '#fef08a',
    true
  );
  const bayMarkMat = new THREE.MeshBasicMaterial({
    map: bayMarkTex,
    transparent: true,
    opacity: 0.94,
  });
  const bayMarking = new THREE.Mesh(new THREE.PlaneGeometry(16.5, 8.2), bayMarkMat);
  bayMarking.rotation.x = -Math.PI / 2;
  bayMarking.position.set(center.x, 0.058, center.z - 1.2);
  schoolGroundGroup.add(bayMarking);

  // Glowing pulsing yellow ground ring centered at (-38, 0, -86.5)
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
  });
  const pulsingRing = new THREE.Mesh(new THREE.RingGeometry(5.0, 6.1, 36), ringMat);
  pulsingRing.rotation.x = -Math.PI / 2;
  pulsingRing.position.set(center.x, 0.075, center.z);
  pulsingRing.userData.noMerge = true;
  pulsingRing.onBeforeRender = () => {
    const t = performance.now() * 0.004;
    const pulse = 0.94 + Math.sin(t) * 0.07;
    pulsingRing.scale.set(pulse, pulse, 1);
    ringMat.opacity = 0.54 + (Math.sin(t) * 0.5 + 0.5) * 0.38;
  };
  schoolGroundGroup.add(pulsingRing);

  const innerPad = new THREE.Mesh(
    new THREE.CircleGeometry(4.9, 36),
    new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
    })
  );
  innerPad.rotation.x = -Math.PI / 2;
  innerPad.position.set(center.x, 0.065, center.z);
  schoolGroundGroup.add(innerPad);

  // Overhead "SUNNYVALE PRIMARY SCHOOL" Arch spanning wide across bay entrance (x = -49.6 .. -26.4)
  const brickMat = flatMat(0xb84a39, 0.88, 0.02, {
    map: getHouseWallTexture('brick', 4, 2) ?? undefined,
  });
  const creamMat = flatMat(0xfdf4dc, 0.85);
  const navyMat = flatMat(0x1e3a8a, 0.75);
  const goldMat = flatMat(0xfacc15, 0.48, 0.25);
  const darkSlateMat = flatMat(0x3a4352, 0.84);
  const schoolRoofMat = flatMat(0x3a4352, 0.86, 0.03, {
    map: getRoofTexture('tiles', 0.45, 0.45) ?? undefined,
  });
  const glassMat = flatMat(0x7dd3fc, 0.2, 0.2);

  for (const px of [-49.6, -26.4]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.05, 7.2, 1.05), brickMat);
    pillar.position.set(px, 3.6, -83.5);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    schoolCastersGroup.add(pillar);

    const cap = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.45, 1.3), creamMat);
    cap.position.set(px, 7.3, -83.5);
    schoolCastersGroup.add(cap);

    addStaticBox(world, px, 3.6, -83.5, 0.55, 3.6, 0.55);
  }

  const schoolSignTex = createFacilityBannerTexture(
    isBayside ? 'BAYSIDE PRIMARY SCHOOL' : 'SUNNYVALE PRIMARY SCHOOL',
    '#1e3a8a',
    '#fef9c3',
    '#facc15',
    'school'
  );
  const schoolSignFace = new THREE.MeshStandardMaterial({
    map: schoolSignTex,
    roughness: 0.45,
    flatShading: true,
  });
  const signBeam = new THREE.Mesh(new THREE.BoxGeometry(24.2, 2.3, 0.65), [
    navyMat,
    navyMat,
    navyMat,
    navyMat,
    schoolSignFace,
    schoolSignFace,
  ]);
  signBeam.position.set(cx, 7.0, -83.5);
  signBeam.castShadow = false;
  schoolCastersGroup.add(signBeam);

  // Cute Yellow Bus-Stop Shelter tucked safely west of the pull-in bay at (-53, 0, -88)
  const shelter = new THREE.Group();
  shelter.position.set(-53.0, 0, -88.0);
  const shelterRoof = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 2.1), goldMat);
  shelterRoof.position.set(0, 2.55, 0);
  shelterRoof.castShadow = true;
  shelter.add(shelterRoof);

  const shelterBack = new THREE.Mesh(
    new THREE.BoxGeometry(3.1, 2.2, 0.12),
    new THREE.MeshStandardMaterial({
      color: 0xbae6fd,
      roughness: 0.2,
      transparent: true,
      opacity: 0.65,
      flatShading: true,
    })
  );
  shelterBack.position.set(0, 1.25, -0.82);
  shelter.add(shelterBack);

  for (const sx of [-1.45, 1.45]) {
    for (const sz of [-0.82, 0.72]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.5, 0.14), navyMat);
      post.position.set(sx, 1.25, sz);
      post.castShadow = true;
      shelter.add(post);
    }
  }
  const busBench = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.14, 0.55), flatMat(0xa66e46, 0.85));
  busBench.position.set(0, 0.55, -0.35);
  shelter.add(busBench);

  // Little round yellow BUS STOP lollipop sign next to shelter
  const signPost = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.8, 6), darkSlateMat);
  signPost.position.set(2.1, 1.4, 0.55);
  shelter.add(signPost);
  const lollipop = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.1, 12), goldMat);
  lollipop.rotation.x = Math.PI / 2;
  lollipop.position.set(2.1, 2.75, 0.55);
  shelter.add(lollipop);
  schoolCastersGroup.add(shelter);
  addStaticBox(world, -53.0, 1.3, -88.0, 1.7, 1.3, 1.05);

  // --- Charming Low-Poly Red-Brick & Cream Schoolhouse (centered at x = -38, z = -124) ---
  const schoolHouse = new THREE.Group();
  schoolHouse.position.set(cx, 0, -124);

  // Central two-story brick hall
  const mainHall = new THREE.Mesh(new THREE.BoxGeometry(17.5, 7.6, 12.0), brickMat);
  mainHall.position.y = 3.8;
  mainHall.castShadow = true;
  mainHall.receiveShadow = true;
  schoolHouse.add(mainHall);

  // Cream stone foundation & upper cornice trim
  const baseTrim = new THREE.Mesh(new THREE.BoxGeometry(18.0, 0.9, 12.5), creamMat);
  baseTrim.position.y = 0.45;
  schoolHouse.add(baseTrim);
  const cornice = new THREE.Mesh(new THREE.BoxGeometry(18.2, 0.5, 12.6), creamMat);
  cornice.position.y = 7.6;
  schoolHouse.add(cornice);

  // Gabled pitched roof (4-sided pyramid stretched cleanly + triangular gable faces)
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-6.3, 0);
  gableShape.lineTo(6.3, 0);
  gableShape.lineTo(0, 3.6);
  gableShape.closePath();
  const mainRoofGeo = new THREE.ExtrudeGeometry(gableShape, {
    depth: 18.2,
    bevelEnabled: false,
  });
  mainRoofGeo.rotateY(Math.PI / 2);
  mainRoofGeo.translate(-9.1, 7.8, 0);
  const mainRoof = new THREE.Mesh(mainRoofGeo, schoolRoofMat);
  mainRoof.castShadow = true;
  mainRoof.receiveShadow = true;
  schoolHouse.add(mainRoof);

  // Flanking East & West classroom wings
  for (const side of [-1, 1]) {
    const wx = side * 13.0;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(9.0, 5.4, 9.4), brickMat);
    wing.position.set(wx, 2.7, -0.5);
    wing.castShadow = true;
    wing.receiveShadow = true;
    schoolHouse.add(wing);

    const wingTrim = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.45, 9.8), creamMat);
    wingTrim.position.set(wx, 5.45, -0.5);
    schoolHouse.add(wingTrim);

    const wingGable = new THREE.Shape();
    wingGable.moveTo(-5.0, 0);
    wingGable.lineTo(5.0, 0);
    wingGable.lineTo(0, 2.6);
    wingGable.closePath();
    const wingRoofGeo = new THREE.ExtrudeGeometry(wingGable, {
      depth: 9.4,
      bevelEnabled: false,
    });
    wingRoofGeo.rotateY(Math.PI / 2);
    wingRoofGeo.translate(wx - 4.7, 5.65, -0.5);
    const wingRoof = new THREE.Mesh(wingRoofGeo, schoolRoofMat);
    wingRoof.castShadow = true;
    schoolHouse.add(wingRoof);

    // Wing classroom windows on south & north faces
    for (const wz of [4.25, -5.25]) {
      for (const ox of [-2.2, 2.2]) {
        const winFrame = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.0, 0.2), creamMat);
        winFrame.position.set(wx + ox, 3.0, wz);
        schoolHouse.add(winFrame);
        const winPane = new THREE.Mesh(new THREE.BoxGeometry(1.85, 1.65, 0.24), glassMat);
        winPane.position.set(wx + ox, 3.0, wz);
        schoolHouse.add(winPane);
      }
    }
  }

  // Main hall classroom windows (2 rows on south front + north back)
  for (const wz of [6.06, -6.06]) {
    for (const wy of [2.5, 5.6]) {
      for (const ox of [-6.0, -3.2, 3.2, 6.0]) {
        const winFrame = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.85, 0.2), creamMat);
        winFrame.position.set(ox, wy, wz);
        schoolHouse.add(winFrame);
        const winPane = new THREE.Mesh(new THREE.BoxGeometry(1.58, 1.52, 0.24), glassMat);
        winPane.position.set(ox, wy, wz);
        schoolHouse.add(winPane);
      }
    }
  }

  // Front Portico with cream columns & double wooden doors facing South (+Z)
  const porticoSteps = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.45, 2.6), creamMat);
  porticoSteps.position.set(0, 0.22, 7.1);
  schoolHouse.add(porticoSteps);

  const porticoRoof = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.55, 2.8), creamMat);
  porticoRoof.position.set(0, 4.35, 7.1);
  porticoRoof.castShadow = true;
  schoolHouse.add(porticoRoof);

  for (const px of [-2.6, -1.1, 1.1, 2.6]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 3.8, 8), creamMat);
    col.position.set(px, 2.3, 8.1);
    col.castShadow = true;
    schoolHouse.add(col);
  }
  const doubleDoors = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3.0, 0.25), navyMat);
  doubleDoors.position.set(0, 1.9, 6.08);
  schoolHouse.add(doubleDoors);

  // --- Clock Tower & Golden Bell atop the main roof ridge (solidly anchored into gable) ---
  const clockTower = new THREE.Group();
  clockTower.position.set(0, 9.0, 0);

  const towerBase = new THREE.Mesh(new THREE.BoxGeometry(3.8, 4.8, 3.8), creamMat);
  towerBase.position.y = 2.4;
  towerBase.castShadow = true;
  clockTower.add(towerBase);

  // Clock dials on all 4 sides of tower
  const clockRimMat = flatMat(0x1f2937, 0.5);
  const clockFaceMat = flatMat(0xffffff, 0.4);
  const dialPositions: [number, number, number, number][] = [
    [0, 3.4, 1.94, 0],
    [0, 3.4, -1.94, Math.PI],
    [1.94, 3.4, 0, Math.PI / 2],
    [-1.94, 3.4, 0, -Math.PI / 2],
  ];
  for (const [dx, dy, dz, ry] of dialPositions) {
    const dialGroup = new THREE.Group();
    dialGroup.position.set(dx, dy, dz);
    dialGroup.rotation.y = ry;
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.1, 14), clockRimMat);
    rim.rotation.x = Math.PI / 2;
    const face = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.82, 0.12, 14), clockFaceMat);
    face.rotation.x = Math.PI / 2;
    const hourHand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.48, 0.04), clockRimMat);
    hourHand.position.set(0.14, 0.14, 0.08);
    hourHand.rotation.z = -0.7;
    const minHand = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.65, 0.04), clockRimMat);
    minHand.position.set(0, 0.25, 0.09);
    dialGroup.add(rim, face, hourHand, minHand);
    clockTower.add(dialGroup);
  }

  // Open belfry posts + shiny golden school bell
  for (const bx of [-1.25, 1.25]) {
    for (const bz of [-1.25, 1.25]) {
      const bPost = new THREE.Mesh(new THREE.BoxGeometry(0.26, 1.8, 0.26), creamMat);
      bPost.position.set(bx, 5.7, bz);
      clockTower.add(bPost);
    }
  }
  const bell = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.95, 10), goldMat);
  bell.position.set(0, 5.7, 0);
  bell.castShadow = true;
  clockTower.add(bell);

  // Spire roof & gold finial
  const spire = new THREE.Mesh(new THREE.ConeGeometry(2.6, 3.2, 4), darkSlateMat);
  spire.rotation.y = Math.PI / 4;
  spire.position.y = 8.1;
  spire.castShadow = true;
  clockTower.add(spire);

  const spireFinial = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), goldMat);
  spireFinial.position.y = 9.85;
  clockTower.add(spireFinial);

  schoolHouse.add(clockTower);
  schoolCastersGroup.add(schoolHouse);
  // Single clean collider for the schoolhouse footprint
  addStaticBox(world, cx, 4.0, -124, 17.6, 4.0, 6.2);

  // --- Flagpole in the paved courtyard at (-38, 0, -104) ---
  const flagGroup = new THREE.Group();
  flagGroup.position.set(cx, 0, -104);
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 0.4, 8), creamMat);
  plinth.position.y = 0.2;
  flagGroup.add(plinth);
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.11, 9.2, 8),
    flatMat(0xd1d5db, 0.35, 0.65)
  );
  pole.position.y = 4.8;
  pole.castShadow = true;
  flagGroup.add(pole);
  const poleOrb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), goldMat);
  poleOrb.position.y = 9.45;
  flagGroup.add(poleOrb);

  const flagPivot = new THREE.Group();
  flagPivot.position.set(0.08, 8.6, 0);
  flagPivot.userData.noMerge = true;
  const flagCloth = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.1, 0.06), flatMat(0x22c55e, 0.7));
  flagCloth.position.x = 1.05;
  const flagStripe = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.32, 0.08), goldMat);
  flagStripe.position.x = 1.05;
  flagPivot.add(flagCloth, flagStripe);
  flagPivot.onBeforeRender = () => {
    flagPivot.rotation.y = Math.sin(performance.now() * 0.004) * 0.22;
  };
  flagGroup.add(flagPivot);
  schoolCastersGroup.add(flagGroup);
  addStaticBox(world, cx, 2.0, -104, 0.6, 2.0, 0.6);

  // --- Colorful Playground (East Yard: x in [-21, -10], z in [-112, -92]) ---
  const playMat = new THREE.Mesh(
    new THREE.BoxGeometry(11.5, 0.05, 19.0),
    flatMat(0x38bdf8, 0.85)
  );
  playMat.position.set(-15.5, 0.025, -102.0);
  playMat.receiveShadow = true;
  schoolGroundGroup.add(playMat);

  // Swing Set at (-15.5, 0, -106.5)
  const swingGroup = new THREE.Group();
  swingGroup.position.set(-15.5, 0, -106.5);
  const redPlayMat = flatMat(0xef4444, 0.55);
  const bluePlayMat = flatMat(0x2563eb, 0.55);
  const chainMat = flatMat(0x64748b, 0.4, 0.6);
  const topBar = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 5.4, 8), redPlayMat);
  topBar.rotation.z = Math.PI / 2;
  topBar.position.y = 3.2;
  topBar.castShadow = true;
  swingGroup.add(topBar);

  const legLen = 3.38;
  const halfLeg = legLen * 0.5;
  for (const sx of [-2.5, 2.5]) {
    for (const tilt of [-0.32, 0.32]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, legLen, 6), bluePlayMat);
      leg.position.set(sx, 1.6, Math.sin(tilt) * halfLeg);
      leg.rotation.x = -tilt;
      leg.castShadow = true;
      swingGroup.add(leg);
    }
    const crossBrace = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 1.1, 6),
      redPlayMat
    );
    crossBrace.position.set(sx, 1.6, 0);
    crossBrace.rotation.x = Math.PI / 2;
    crossBrace.castShadow = true;
    swingGroup.add(crossBrace);
  }
  for (const seatX of [-1.0, 1.0]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.08, 0.36), goldMat);
    seat.position.set(seatX, 0.85, 0);
    seat.castShadow = true;
    swingGroup.add(seat);
    for (const cxOff of [-0.34, 0.34]) {
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 2.35, 5), chainMat);
      chain.position.set(seatX + cxOff, 2.02, 0);
      swingGroup.add(chain);
    }
  }
  schoolCastersGroup.add(swingGroup);
  addStaticBox(world, -15.5, 1.6, -106.5, 2.6, 1.6, 1.0);

  // Colorful Slide at (-15.5, 0, -97.5)
  const slideGroup = new THREE.Group();
  slideGroup.position.set(-15.5, 0, -97.5);
  const plat = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.18, 1.6), redPlayMat);
  plat.position.set(0, 2.2, -1.4);
  plat.castShadow = true;
  slideGroup.add(plat);
  for (const lx of [-0.7, 0.7]) {
    for (const lz of [-2.1, -0.7]) {
      const sLeg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.2, 0.14), bluePlayMat);
      sLeg.position.set(lx, 1.1, lz);
      slideGroup.add(sLeg);
    }
  }
  const chute = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.14, 4.2), goldMat);
  chute.position.set(0, 1.15, 0.9);
  chute.rotation.x = 0.56;
  chute.castShadow = true;
  slideGroup.add(chute);
  schoolCastersGroup.add(slideGroup);
  addStaticBox(world, -15.5, 1.1, -97.8, 0.95, 1.1, 2.2);

  // --- Colorful Hopscotch Court (West Yard: x in [-66, -54], z in [-112, -96]) ---
  const hopBase = new THREE.Mesh(
    new THREE.BoxGeometry(11.5, 0.045, 15.0),
    flatMat(0x94a3b8, 0.88)
  );
  hopBase.position.set(-60.0, 0.022, -104.0);
  hopBase.receiveShadow = true;
  schoolGroundGroup.add(hopBase);

  const hopColors = [0xef4444, 0xf97316, 0xfacc15, 0x22c55e, 0x3b82f6, 0xa855f7, 0xec4899];
  const hopLayout: [number, number][] = [
    [0, -4.8],
    [0, -3.4],
    [0, -2.0],
    [-0.75, -0.6],
    [0.75, -0.6],
    [0, 0.8],
    [-0.75, 2.2],
    [0.75, 2.2],
    [0, 3.6],
    [0, 5.0],
  ];
  for (let i = 0; i < hopLayout.length; i++) {
    const [hx, hz] = hopLayout[i];
    const tile = new THREE.Mesh(
      new THREE.BoxGeometry(1.25, 0.02, 1.25),
      flatMat(hopColors[i % hopColors.length], 0.72)
    );
    tile.position.set(-60.0 + hx, 0.055, -104.0 + hz);
    schoolGroundGroup.add(tile);
  }

  // Campus trees along north/west/east edges (well clear of buildings & drop-off bay)
  const schoolTrees: [number, number, 'deciduous' | 'pine' | 'jacaranda'][] = [
    [-64, -135, 'deciduous'],
    [-12, -135, 'jacaranda'],
    [-64, -118, 'pine'],
    [-12, -118, 'deciduous'],
    [-64, -88, 'jacaranda'],
    [-12, -88, 'deciduous'],
  ];
  for (let i = 0; i < schoolTrees.length; i++) {
    const [tx, tz, variant] = schoolTrees[i];
    destructibleSpawns.push({
      kind: 'tree',
      x: tx,
      z: tz,
      yaw: i * 1.2,
      treeVariant: variant,
    });
  }

  staticGroundGroup.add(schoolGroundGroup);
  staticCastersGroup.add(schoolCastersGroup);
  return { center, radius };
}

function createHospitalCampusBlock(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[],
  isBayside: boolean
): TipZoneInfo {
  // NE Civic Block: x in [+6, +70], z in [-142, -82], center (+38, -112)
  const center = new THREE.Vector3(38, 0, -86.5);
  const radius = 9.5;

  const hospGroundGroup = new THREE.Group();
  const hospCastersGroup = new THREE.Group();
  const cx = 38;

  // Campus lawn base
  const lawn = new THREE.Mesh(
    new THREE.BoxGeometry(61.2, 0.04, 57.2),
    flatMat(isBayside ? 0x8ad56e : 0x6ec95a, 0.92)
  );
  lawn.position.set(cx, 0.012, -112);
  lawn.receiveShadow = true;
  hospGroundGroup.add(lawn);

  // Clean concrete medical plaza apron surrounding hospital & ambulance canopy
  const plazaSlab = new THREE.Mesh(
    new THREE.BoxGeometry(46.0, 0.045, 42.0),
    flatMat(0xdbe1e8, 0.88)
  );
  plazaSlab.position.set(cx, 0.02, -116);
  plazaSlab.receiveShadow = true;
  hospGroundGroup.add(plazaSlab);

  // Wide emergency pull-in bay joining North St cleanly (x in 27..49, z in -95..-81.5)
  const bayAsphalt = new THREE.Mesh(
    new THREE.BoxGeometry(22.0, 0.05, 14.0),
    flatMat(0x47505c, 0.9)
  );
  bayAsphalt.position.set(cx, 0.022, -88.5);
  bayAsphalt.receiveShadow = true;
  hospGroundGroup.add(bayAsphalt);

  // Red & white chevron stripe threshold across ER bay entrance (z = -82.4)
  const chevronTex = createRedWhiteChevronTexture();
  const chevronMat = new THREE.MeshStandardMaterial({
    map: chevronTex,
    roughness: 0.7,
    flatShading: true,
  });
  const entryChevron = new THREE.Mesh(new THREE.PlaneGeometry(20.6, 1.35), chevronMat);
  entryChevron.rotation.x = -Math.PI / 2;
  entryChevron.position.set(cx, 0.056, -82.4);
  hospGroundGroup.add(entryChevron);

  // Painted red-and-white ER bay ground markings
  const erBayTex = createBayMarkingTexture(
    'EMERGENCY ER DROP-OFF',
    'AMBULANCE BAY — STOP & HONK',
    '#ef4444',
    '#ffffff',
    '#ffffff',
    false
  );
  const erBayMat = new THREE.MeshBasicMaterial({
    map: erBayTex,
    transparent: true,
    opacity: 0.95,
  });
  const erBayMarking = new THREE.Mesh(new THREE.PlaneGeometry(16.5, 8.2), erBayMat);
  erBayMarking.rotation.x = -Math.PI / 2;
  erBayMarking.position.set(center.x, 0.058, center.z - 1.2);
  hospGroundGroup.add(erBayMarking);

  // Glowing pulsing red/cyan ground ring centered at (38, 0, -86.5)
  const outerRingMat = new THREE.MeshBasicMaterial({
    color: 0xff3b4e,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
  });
  const pulsingRing = new THREE.Mesh(new THREE.RingGeometry(5.1, 6.2, 36), outerRingMat);
  pulsingRing.rotation.x = -Math.PI / 2;
  pulsingRing.position.set(center.x, 0.076, center.z);
  pulsingRing.userData.noMerge = true;

  const innerRingMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
  });
  const innerRing = new THREE.Mesh(new THREE.RingGeometry(4.45, 5.05, 36), innerRingMat);
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.set(center.x, 0.074, center.z);
  innerRing.userData.noMerge = true;

  pulsingRing.onBeforeRender = () => {
    const t = performance.now() * 0.005;
    const pulse = 0.94 + Math.sin(t) * 0.07;
    pulsingRing.scale.set(pulse, pulse, 1);
    innerRing.scale.set(pulse, pulse, 1);
    const wave = Math.sin(t) * 0.5 + 0.5;
    outerRingMat.opacity = 0.45 + wave * 0.45;
    innerRingMat.opacity = 0.45 + (1 - wave) * 0.45;
  };
  hospGroundGroup.add(pulsingRing, innerRing);

  const innerPad = new THREE.Mesh(
    new THREE.CircleGeometry(4.4, 36),
    new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
    })
  );
  innerPad.rotation.x = -Math.PI / 2;
  innerPad.position.set(center.x, 0.065, center.z);
  hospGroundGroup.add(innerPad);

  // Overhead "SUBURB GENERAL HOSPITAL" Arch spanning wide across bay entrance (x = 26.4 .. 49.6)
  const whiteMat = flatMat(0xf4f7fa, 0.78);
  const tealMat = flatMat(0x0d9488, 0.68);
  const lightTealMat = flatMat(0x14b8a6, 0.65);
  const darkTrimMat = flatMat(0x1e293b, 0.75);
  const glassMat = flatMat(0x67e8f9, 0.18, 0.25);
  const glowRedMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 0.95,
    roughness: 0.35,
    flatShading: true,
  });

  for (const px of [26.4, 49.6]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.05, 7.4, 1.05), whiteMat);
    pillar.position.set(px, 3.7, -83.5);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    hospCastersGroup.add(pillar);

    const tealBand = new THREE.Mesh(new THREE.BoxGeometry(1.14, 1.1, 1.14), tealMat);
    tealBand.position.set(px, 2.2, -83.5);
    hospCastersGroup.add(tealBand);

    addStaticBox(world, px, 3.7, -83.5, 0.55, 3.7, 0.55);
  }

  const hospSignTex = createFacilityBannerTexture(
    isBayside ? 'BAYSIDE GENERAL HOSPITAL' : 'SUBURB GENERAL HOSPITAL',
    '#0f766e',
    '#ffffff',
    '#ef4444',
    'hospital'
  );
  const hospSignFace = new THREE.MeshStandardMaterial({
    map: hospSignTex,
    roughness: 0.42,
    flatShading: true,
  });
  const signBeam = new THREE.Mesh(new THREE.BoxGeometry(24.2, 2.35, 0.65), [
    tealMat,
    tealMat,
    tealMat,
    tealMat,
    hospSignFace,
    hospSignFace,
  ]);
  signBeam.position.set(cx, 7.1, -83.5);
  signBeam.castShadow = false;
  hospCastersGroup.add(signBeam);

  // Flanking Ambulance Bay totem signs outside the 22m wide pull-in lane
  for (const sx of [25.2, 50.8]) {
    const totem = new THREE.Group();
    totem.position.set(sx, 0, -89.0);
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 3.2, 0.35), whiteMat);
    body.position.y = 1.6;
    body.castShadow = true;
    totem.add(body);
    const topBand = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.65, 0.4), tealMat);
    topBand.position.y = 2.95;
    totem.add(topBand);
    // Mini glowing red cross on both faces of totem
    const cH = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.22, 0.42), glowRedMat);
    cH.position.y = 1.95;
    const cV = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.68, 0.42), glowRedMat);
    cV.position.y = 1.95;
    totem.add(cH, cV);
    hospCastersGroup.add(totem);
  }

  // --- Crisp White & Teal Multi-Story Hospital Building (centered at x = 38, z = -124) ---
  const hospBuilding = new THREE.Group();
  hospBuilding.position.set(cx, 0, -124);
  const hospCladdingMat = flatMat(0xf4f7fa, 0.86, 0.02, {
    map: getCommercialWallTexture(5, 4) ?? undefined,
  });

  // Central 4-story main tower (22m wide x 15.5m tall x 18m deep)
  const mainTower = new THREE.Mesh(new THREE.BoxGeometry(22.0, 15.5, 18.0), hospCladdingMat);
  mainTower.position.y = 7.75;
  mainTower.castShadow = true;
  mainTower.receiveShadow = true;
  hospBuilding.add(mainTower);

  // Horizontal teal architectural floor bands on main tower
  for (const by of [3.8, 7.6, 11.4, 15.25]) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(22.5, 0.55, 18.5), tealMat);
    band.position.y = by;
    hospBuilding.add(band);
  }

  // Flanking 2-story West & East medical wings
  for (const side of [-1, 1]) {
    const wx = side * 16.8;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(12.0, 9.2, 13.6), hospCladdingMat);
    wing.position.set(wx, 4.6, -0.5);
    wing.castShadow = true;
    wing.receiveShadow = true;
    hospBuilding.add(wing);

    for (const wy of [4.5, 9.1]) {
      const wBand = new THREE.Mesh(new THREE.BoxGeometry(12.4, 0.48, 14.0), lightTealMat);
      wBand.position.set(wx, wy, -0.5);
      hospBuilding.add(wBand);
    }

    // Wing glass window ribbons on south & north faces
    for (const wz of [6.36, -7.36]) {
      for (const wy of [2.4, 6.8]) {
        const wGlass = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.9, 0.2), glassMat);
        wGlass.position.set(wx, wy, wz);
        hospBuilding.add(wGlass);
      }
    }
  }

  // Main tower window rows on south & north facades (leaving room for giant red cross on upper south)
  for (const wz of [9.06, -9.06]) {
    for (const wy of [5.7, 9.5, 13.3]) {
      for (const ox of [-7.8, 7.8]) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.95, 0.2), glassMat);
        win.position.set(ox, wy, wz);
        hospBuilding.add(win);
      }
    }
  }

  // HUGE Bright Glowing RED CROSS (+) on South facade & North facade!
  for (const zFace of [9.32, -9.32]) {
    const backing = new THREE.Mesh(new THREE.BoxGeometry(6.6, 6.6, 0.28), whiteMat);
    backing.position.set(0, 10.6, zFace - Math.sign(zFace) * 0.14);
    hospBuilding.add(backing);

    const crossH = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.85, 0.38), glowRedMat);
    crossH.position.set(0, 10.6, zFace);
    const crossV = new THREE.Mesh(new THREE.BoxGeometry(1.85, 5.6, 0.38), glowRedMat);
    crossV.position.set(0, 10.6, zFace);
    hospBuilding.add(crossH, crossV);
  }

  // Covered Ambulance Canopy extending South from main ER entrance (z = +9 .. +19 => world z = -115 .. -105)
  const canopyRoof = new THREE.Mesh(new THREE.BoxGeometry(16.4, 0.72, 10.5), whiteMat);
  canopyRoof.position.set(0, 5.4, 14.0);
  canopyRoof.castShadow = true;
  hospBuilding.add(canopyRoof);

  const canopyFascia = new THREE.Mesh(new THREE.BoxGeometry(16.6, 0.42, 0.25), glowRedMat);
  canopyFascia.position.set(0, 5.45, 19.3);
  hospBuilding.add(canopyFascia);

  const canopyTealTrim = new THREE.Mesh(new THREE.BoxGeometry(16.5, 0.22, 10.6), tealMat);
  canopyTealTrim.position.set(0, 5.82, 14.0);
  hospBuilding.add(canopyTealTrim);

  for (const kx of [-7.4, 7.4]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.75, 5.2, 0.75), tealMat);
    col.position.set(kx, 2.6, 18.6);
    col.castShadow = true;
    hospBuilding.add(col);
    addStaticBox(world, cx + kx, 2.6, -124 + 18.6, 0.45, 2.6, 0.45);
  }

  // Automatic Glass ER Entrance Doors beneath canopy
  const erDoorFrame = new THREE.Mesh(new THREE.BoxGeometry(7.6, 3.8, 0.35), darkTrimMat);
  erDoorFrame.position.set(0, 1.9, 9.05);
  const erGlassDoors = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.3, 0.4), glassMat);
  erGlassDoors.position.set(0, 1.75, 9.08);
  hospBuilding.add(erDoorFrame, erGlassDoors);

  // --- Rooftop Helipad ("H") with pulsing beacons at y = 15.65 ---
  const helipad = new THREE.Group();
  helipad.position.set(0, 15.62, 0);

  const padDeck = new THREE.Mesh(
    new THREE.CylinderGeometry(6.4, 6.6, 0.26, 20),
    flatMat(0x334155, 0.85)
  );
  padDeck.receiveShadow = true;
  helipad.add(padDeck);

  const padRing = new THREE.Mesh(
    new THREE.RingGeometry(4.9, 5.65, 24),
    flatMat(0xfacc15, 0.6)
  );
  padRing.rotation.x = -Math.PI / 2;
  padRing.position.y = 0.16;
  helipad.add(padRing);

  // Bold white "H" in center of helipad
  const hMat = flatMat(0xffffff, 0.5);
  const hLeft = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.06, 4.6), hMat);
  hLeft.position.set(-1.55, 0.16, 0);
  const hRight = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.06, 4.6), hMat);
  hRight.position.set(1.55, 0.16, 0);
  const hBar = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.06, 0.85), hMat);
  hBar.position.set(0, 0.16, 0);
  helipad.add(hLeft, hRight, hBar);

  // 4 rooftop helipad corner beacons
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  for (let b = 0; b < 4; b++) {
    const ba = (b / 4) * Math.PI * 2 + Math.PI / 4;
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 8), beaconMat);
    beacon.position.set(Math.cos(ba) * 6.0, 0.35, Math.sin(ba) * 6.0);
    helipad.add(beacon);
  }
  hospBuilding.add(helipad);

  hospCastersGroup.add(hospBuilding);
  // Single clean collider covering main hospital tower & wings
  addStaticBox(world, cx, 7.8, -124, 22.8, 7.8, 9.1);

  // Ornamental hospital perimeter trees (clear of buildings & ER pull-in bay)
  const hospTrees: [number, number, 'deciduous' | 'pine' | 'jacaranda'][] = [
    [11, -135, 'deciduous'],
    [65, -135, 'pine'],
    [11, -106, 'jacaranda'],
    [65, -106, 'deciduous'],
    [11, -90, 'pine'],
    [65, -90, 'jacaranda'],
  ];
  for (let i = 0; i < hospTrees.length; i++) {
    const [tx, tz, variant] = hospTrees[i];
    destructibleSpawns.push({
      kind: 'tree',
      x: tx,
      z: tz,
      yaw: i * 1.15,
      treeVariant: variant,
    });
  }

  staticGroundGroup.add(hospGroundGroup);
  staticCastersGroup.add(hospCastersGroup);
  return { center, radius };
}

function createTipZone(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  isAlpine = false,
  isArea51 = false
): TipZoneInfo {
  // Big Industrial Tip / Recycling Depot off South-East Avenue
  const center = new THREE.Vector3(38, 0, 92);
  const radius = 9.5;

  const tipGroundGroup = new THREE.Group();
  const tipCastersGroup = new THREE.Group();

  // Wide concrete pad + access driveway seamlessly joining South St (z = +82..103)
  const bayMat = flatMat(0x5b616a, 0.92);
  const bay = new THREE.Mesh(new THREE.BoxGeometry(21.0, 0.06, 22.0), bayMat);
  bay.position.set(38, 0.015, 92.5);
  bay.receiveShadow = true;
  tipGroundGroup.add(bay);

  // Hazard stripe strip across bay entrance (z = 83.4)
  const hazardTex = createHazardStripeTexture();
  const hazardMat = new THREE.MeshStandardMaterial({
    map: hazardTex,
    roughness: 0.75,
    flatShading: true,
  });
  const stripe = new THREE.Mesh(new THREE.PlaneGeometry(18.6, 1.6), hazardMat);
  stripe.rotation.x = -Math.PI / 2;
  stripe.position.set(38, 0.06, 83.4);
  stripe.receiveShadow = true;
  tipGroundGroup.add(stripe);

  // Glowing pulsing green dump ring centered at (38, 0, 92)
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x38ff8c,
    transparent: true,
    opacity: 0.75,
    side: THREE.DoubleSide,
  });
  const pulsingRing = new THREE.Mesh(new THREE.RingGeometry(5.2, 6.3, 36), ringMat);
  pulsingRing.rotation.x = -Math.PI / 2;
  pulsingRing.position.set(center.x, 0.075, center.z);
  pulsingRing.userData.noMerge = true;
  pulsingRing.onBeforeRender = () => {
    const t = performance.now() * 0.0038;
    const pulse = 0.94 + Math.sin(t) * 0.07;
    pulsingRing.scale.set(pulse, pulse, 1);
    ringMat.opacity = 0.52 + (Math.sin(t) * 0.5 + 0.5) * 0.38;
  };
  tipGroundGroup.add(pulsingRing);

  const innerPad = new THREE.Mesh(
    new THREE.CircleGeometry(5.1, 36),
    new THREE.MeshBasicMaterial({
      color: 0x38ff8c,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
    })
  );
  innerPad.rotation.x = -Math.PI / 2;
  innerPad.position.set(center.x, 0.065, center.z);
  tipGroundGroup.add(innerPad);

  // Big yellow-and-black overhead "SUBURBAN TIP & RECYCLING" arch
  const pillarMat = flatMat(0xf9c74f, 0.6);
  const darkMat = flatMat(0x23262b, 0.75);
  for (const px of [29.2, 46.8]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 7.2, 0.95), pillarMat);
    pillar.position.set(px, 3.6, 85.2);
    pillar.castShadow = true;
    tipCastersGroup.add(pillar);

    for (const sy of [1.2, 3.1, 5.0]) {
      const band = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.6, 1.02), darkMat);
      band.position.set(px, sy, 85.2);
      tipCastersGroup.add(band);
    }

    addStaticBox(world, px, 3.6, 85.2, 0.5, 3.6, 0.5);
  }

  const signTex = createTipZoneSignTexture(isArea51);
  const signFaceMat = new THREE.MeshStandardMaterial({
    map: signTex,
    roughness: 0.52,
    flatShading: true,
  });
  const signFrame = new THREE.Mesh(new THREE.BoxGeometry(19.0, 2.4, 0.65), [
    darkMat,
    darkMat,
    darkMat,
    darkMat,
    signFaceMat,
    signFaceMat,
  ]);
  signFrame.position.set(38, 6.9, 85.2);
  signFrame.castShadow = false;
  tipCastersGroup.add(signFrame);

  // Heavy concrete bumper walls framing the bay
  const wallMat = flatMat(0x8a929a, 0.9);
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(20.6, 1.5, 0.9), wallMat);
  backWall.position.set(38, 0.75, 101.6);
  backWall.castShadow = true;
  backWall.receiveShadow = true;
  tipCastersGroup.add(backWall);
  addStaticBox(world, 38, 1.0, 101.6, 10.3, 1.0, 0.55);

  const sideWallL = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.35, 15.8), wallMat);
  sideWallL.position.set(28.1, 0.68, 93.8);
  sideWallL.castShadow = true;
  tipCastersGroup.add(sideWallL);
  addStaticBox(world, 28.1, 1.0, 93.8, 0.48, 1.0, 7.9);

  const sideWallR = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.35, 15.8), wallMat);
  sideWallR.position.set(47.9, 0.68, 93.8);
  sideWallR.castShadow = true;
  tipCastersGroup.add(sideWallR);
  addStaticBox(world, 47.9, 1.0, 93.8, 0.48, 1.0, 7.9);

  // Big rubbish pit behind rear bumper wall with colorful junk mounds & recycling skips
  const pitBase = new THREE.Mesh(
    new THREE.BoxGeometry(20.0, 0.16, 7.2),
    flatMat(0x2c2f33, 0.95)
  );
  pitBase.position.set(38, 0.08, 105.6);
  tipGroundGroup.add(pitBase);

  const junkColors = isArea51
    ? [0x38ff8c, 0x556052, 0x475058, 0xeab308, 0x2f6b3c, 0x6b705c, 0x22c55e]
    : [0x9e7b56, 0x6b705c, 0xd4a373, 0xe76f51, 0x457b9d, 0xf4d35e, 0x43aa8b];
  for (let i = 0; i < 22; i++) {
    const jx = 29.5 + (i % 11) * 1.7 + Math.sin(i * 2.1) * 0.35;
    const jz = 103.6 + Math.floor(i / 11) * 2.8 + Math.cos(i * 1.7) * 0.45;
    const jr = 0.85 + (i % 3) * 0.38;
    const mound = new THREE.Mesh(
      new THREE.DodecahedronGeometry(jr, 0),
      flatMat(junkColors[i % junkColors.length], 0.9)
    );
    mound.position.set(jx, 0.5 + (i % 2) * 0.35, jz);
    mound.scale.set(1.25, 0.8, 1.15);
    mound.rotation.set(i * 0.5, i * 0.9, 0);
    mound.castShadow = true;
    tipCastersGroup.add(mound);
  }

  // Two bright industrial skip bins flanking the Tip (right skip tucked beside rear pit, clear of Council Depot!)
  const skipMat1 = flatMat(0x2a9d8f, 0.7, 0.2);
  const skipMat2 = flatMat(0xe76f51, 0.7, 0.2);
  for (const [sx, sz, mat] of [
    [24.2, 95.0, skipMat1],
    [49.8, 105.6, skipMat2],
  ] as [number, number, THREE.MeshStandardMaterial][]) {
    const skip = new THREE.Mesh(new THREE.BoxGeometry(3.0, 2.0, 4.8), mat);
    skip.position.set(sx, 1.0, sz);
    skip.castShadow = true;
    skip.receiveShadow = true;
    tipCastersGroup.add(skip);
    addStaticBox(world, sx, 1.0, sz, 1.55, 1.0, 2.45);
  }

  if (isAlpine) {
    // Crisp winter snow caps resting on Tip sign arch & bumper walls
    const snowMat = flatMat(0xf8fafc, 0.8);
    const archSnow = new THREE.Mesh(new THREE.BoxGeometry(19.2, 0.34, 0.82), snowMat);
    archSnow.position.set(38, 8.22, 85.2);
    tipCastersGroup.add(archSnow);

    const backWallSnow = new THREE.Mesh(new THREE.BoxGeometry(20.6, 0.24, 0.96), snowMat);
    backWallSnow.position.set(38, 1.6, 101.6);
    tipCastersGroup.add(backWallSnow);
  }

  staticGroundGroup.add(tipGroundGroup);
  staticCastersGroup.add(tipCastersGroup);

  return { center, radius };
}

/**
 * Builds the "COUNCIL DEPOT — UPGRADES & REPAIRS" industrial garage & service forecourt
 * immediately East of the Tip Depot (center = (60, 0, 92), radius = 8.5, 22m clear of Tip center).
 * Present in BOTH Sunnyvale Suburbs and Bayside Heights; serves as the Bin Truck's home shift spawn!
 */
function createCouncilDepot(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  isAlpine = false,
  isArea51 = false
): TipZoneInfo {
  const depotX = 60;
  const depotZ = 92;
  const center = new THREE.Vector3(depotX, 0, depotZ);
  const radius = 8.5;

  const depotGroundGroup = new THREE.Group();
  const depotCastersGroup = new THREE.Group();

  const concreteMat = flatMat(isArea51 ? 0x6e7377 : 0x636b75, 0.9);
  const apronBorderMat = flatMat(0x47505a, 0.9);
  const creamWallMat = flatMat(isArea51 ? 0x7b7f6b : 0xf2eee3, 0.86, 0.02, {
    map: getCommercialWallTexture(4, 1.5) ?? undefined,
  });
  const creamRibMat = flatMat(isArea51 ? 0x5d6452 : 0xe2dccd, 0.86);
  const councilGreenMat = flatMat(isArea51 ? 0x4a5542 : 0x1b6b4c, 0.82);
  const councilBlueMat = flatMat(isArea51 ? 0x363d42 : 0x1d4e89, 0.78);
  const roofBlueMat = flatMat(isArea51 ? 0x3b4248 : 0x285a84, 0.82, 0.1, {
    map: getRoofTexture('corrugated', 0.5, 0.5) ?? undefined,
  });
  const darkMetalMat = flatMat(0x262b33, 0.65, 0.35);
  const rollerSteelMat = flatMat(0x94a3b8, 0.55, 0.42);
  const interiorDarkMat = flatMat(0x1e242c, 0.92);
  const amberGlowMat = flatMat(0xfacc15, 0.35, 0.1, {
    emissive: new THREE.Color(0xf59e0b),
    emissiveIntensity: 0.95,
  });
  const blueGlowMat = flatMat(0x38bdf8, 0.32, 0.1, {
    emissive: new THREE.Color(0x0ea5e9),
    emissiveIntensity: 0.95,
  });
  const warmLightMat = flatMat(0xfff7cc, 0.25, 0.05, {
    emissive: new THREE.Color(0xffe58f),
    emissiveIntensity: 1.35,
  });

  // 1. Wide concrete service forecourt seamlessly joining South St (x = 52..68, z = 81.5..101.5)
  const forecourt = new THREE.Mesh(new THREE.BoxGeometry(16.2, 0.06, 20.2), concreteMat);
  forecourt.position.set(depotX, 0.015, 91.5);
  forecourt.receiveShadow = true;
  depotGroundGroup.add(forecourt);

  // Rear concrete foundation slab beneath garage
  const slab = new THREE.Mesh(new THREE.BoxGeometry(16.6, 0.08, 10.6), apronBorderMat);
  slab.position.set(depotX, 0.02, 106.0);
  slab.receiveShadow = true;
  depotGroundGroup.add(slab);

  // Entry amber-and-blue safety stripe threshold along South St mouth (z = 83.1)
  const depotStripeTex = createDepotStripeTexture();
  const depotStripeMat = new THREE.MeshStandardMaterial({
    map: depotStripeTex,
    roughness: 0.72,
    flatShading: true,
  });
  const entryStripe = new THREE.Mesh(new THREE.PlaneGeometry(14.8, 1.35), depotStripeMat);
  entryStripe.rotation.x = -Math.PI / 2;
  entryStripe.position.set(depotX, 0.058, 83.1);
  entryStripe.receiveShadow = true;
  depotGroundGroup.add(entryStripe);

  // Glowing amber & blue guide stripe runners leading from South St right into the Workshop Bay
  for (const side of [-1, 1]) {
    const amberLine = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.02, 16.4), amberGlowMat);
    amberLine.position.set(depotX + side * 3.85, 0.055, 92.6);
    depotGroundGroup.add(amberLine);

    const blueLine = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.02, 16.4), blueGlowMat);
    blueLine.position.set(depotX + side * 4.25, 0.055, 92.6);
    depotGroundGroup.add(blueLine);
  }

  // 2. Glowing pulsing blue-gold ground ring for depotZone (center = (60, 0, 92), radius = 8.5)
  const outerRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });
  const outerRing = new THREE.Mesh(new THREE.RingGeometry(4.75, 5.65, 36), outerRingMat);
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.set(center.x, 0.078, center.z);
  outerRing.userData.noMerge = true;

  const innerRingMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });
  const innerRing = new THREE.Mesh(new THREE.RingGeometry(3.95, 4.68, 36), innerRingMat);
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.set(center.x, 0.074, center.z);
  innerRing.userData.noMerge = true;

  outerRing.onBeforeRender = () => {
    const t = performance.now() * 0.0042;
    const pulse = 0.94 + Math.sin(t) * 0.065;
    outerRing.scale.set(pulse, pulse, 1);
    innerRing.scale.set(pulse, pulse, 1);
    const wave = Math.sin(t) * 0.5 + 0.5;
    outerRingMat.opacity = 0.48 + wave * 0.44;
    innerRingMat.opacity = 0.48 + (1 - wave) * 0.44;
  };
  depotGroundGroup.add(outerRing, innerRing);

  const innerPad = new THREE.Mesh(
    new THREE.CircleGeometry(3.9, 36),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
    })
  );
  innerPad.rotation.x = -Math.PI / 2;
  innerPad.position.set(center.x, 0.064, center.z);
  depotGroundGroup.add(innerPad);

  // 3. Corrugated Council Green / Blue / Cream Industrial Garage & Workshop Building
  const bldgZ = 106.0;
  const bldgW = 15.4;
  const bldgD = 9.4;
  const bldgH = 5.8;
  const frontZ = bldgZ - bldgD / 2; // 101.3

  const mainShell = new THREE.Mesh(new THREE.BoxGeometry(bldgW, bldgH, bldgD), creamWallMat);
  mainShell.position.set(depotX, bldgH / 2, bldgZ);
  mainShell.castShadow = true;
  mainShell.receiveShadow = true;
  depotCastersGroup.add(mainShell);

  // Corrugated vertical siding ribs on front flanks & sides
  for (const rx of [-7.1, -6.3, -5.5, -4.7, 4.7, 5.5, 6.3, 7.1]) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.14, bldgH - 0.4, 0.12), creamRibMat);
    rib.position.set(depotX + rx, bldgH / 2, frontZ - 0.04);
    depotCastersGroup.add(rib);
  }
  for (const side of [-1, 1]) {
    for (let rz = -3.8; rz <= 3.81; rz += 1.25) {
      const sideRib = new THREE.Mesh(new THREE.BoxGeometry(0.12, bldgH - 0.4, 0.16), creamRibMat);
      sideRib.position.set(depotX + side * (bldgW / 2 + 0.04), bldgH / 2, bldgZ + rz);
      depotCastersGroup.add(sideRib);
    }
  }

  // Council emerald-green lower dado band wrapping the building (split on front for open bay!)
  const backDado = new THREE.Mesh(new THREE.BoxGeometry(bldgW + 0.24, 1.75, 0.24), councilGreenMat);
  backDado.position.set(depotX, 0.88, bldgZ + bldgD / 2 + 0.04);
  depotCastersGroup.add(backDado);

  for (const side of [-1, 1]) {
    const sideDado = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 1.75, bldgD + 0.2),
      councilGreenMat
    );
    sideDado.position.set(depotX + side * (bldgW / 2 + 0.04), 0.88, bldgZ);
    depotCastersGroup.add(sideDado);

    const frontFlankDado = new THREE.Mesh(
      new THREE.BoxGeometry(3.9, 1.75, 0.24),
      councilGreenMat
    );
    frontFlankDado.position.set(depotX + side * 5.85, 0.88, frontZ - 0.04);
    depotCastersGroup.add(frontFlankDado);
  }

  // Council navy-blue upper fascia band wrapping top perimeter
  const fascia = new THREE.Mesh(
    new THREE.BoxGeometry(bldgW + 0.36, 0.85, bldgD + 0.36),
    councilBlueMat
  );
  fascia.position.set(depotX, bldgH - 0.15, bldgZ);
  fascia.castShadow = true;
  depotCastersGroup.add(fascia);

  // Sloped industrial low-poly gable roof + skylights + rotary vents
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-bldgW / 2 - 0.6, 0);
  roofShape.lineTo(bldgW / 2 + 0.6, 0);
  roofShape.lineTo(0, 2.0);
  roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
    depth: bldgD + 1.0,
    bevelEnabled: false,
  });
  roofGeo.translate(0, 0, -(bldgD + 1.0) / 2);
  const pitchedRoof = new THREE.Mesh(roofGeo, roofBlueMat);
  pitchedRoof.position.set(depotX, bldgH + 0.22, bldgZ);
  pitchedRoof.castShadow = true;
  pitchedRoof.receiveShadow = true;
  depotCastersGroup.add(pitchedRoof);

  // Roof ridge cap & spinning-style whirlybird vents
  const ridgeCap = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.26, bldgD + 1.1), councilGreenMat);
  ridgeCap.position.set(depotX, bldgH + 2.24, bldgZ);
  depotCastersGroup.add(ridgeCap);

  for (const vz of [-2.4, 2.2]) {
    const ventBase = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.45, 7), rollerSteelMat);
    ventBase.position.set(depotX + 3.2, bldgH + 1.45, bldgZ + vz);
    const ventDome = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), rollerSteelMat);
    ventDome.position.set(depotX + 3.2, bldgH + 1.85, bldgZ + vz);
    depotCastersGroup.add(ventBase, ventDome);
  }

  // Wide Open Workshop Bay Roller Door (centered at x = depotX, frontZ = 101.3)
  const bayW = 7.2;
  const bayH = 4.45;
  const bayBackdrop = new THREE.Mesh(new THREE.BoxGeometry(bayW, bayH, 0.26), interiorDarkMat);
  bayBackdrop.position.set(depotX, bayH / 2 + 0.05, frontZ - 0.04);
  depotCastersGroup.add(bayBackdrop);

  // Interior workshop details visible inside the open roller bay (twin yellow hydraulic hoist posts, overhead lights, tool chest)
  for (const hx of [-2.35, 2.35]) {
    const hoistPost = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.6, 0.24), amberGlowMat);
    hoistPost.position.set(depotX + hx, 1.85, frontZ - 0.14);
    depotCastersGroup.add(hoistPost);
  }
  const interiorLightBar = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.18, 0.22), warmLightMat);
  interiorLightBar.position.set(depotX, bayH - 0.32, frontZ - 0.15);
  depotCastersGroup.add(interiorLightBar);

  const interiorCabinet = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 1.25, 0.24),
    flatMat(0xdc2626, 0.55, 0.25)
  );
  interiorCabinet.position.set(depotX - 0.85, 0.72, frontZ - 0.14);
  depotCastersGroup.add(interiorCabinet);

  // Rolled-up corrugated steel shutter cassette & top 3 slats tucked at top of roller door
  const shutterBox = new THREE.Mesh(
    new THREE.BoxGeometry(bayW + 0.45, 0.62, 0.52),
    rollerSteelMat
  );
  shutterBox.position.set(depotX, bayH + 0.28, frontZ - 0.18);
  shutterBox.castShadow = true;
  depotCastersGroup.add(shutterBox);

  for (let slat = 0; slat < 3; slat++) {
    const slatBar = new THREE.Mesh(
      new THREE.BoxGeometry(bayW + 0.1, 0.14, 0.14),
      slat % 2 === 0 ? rollerSteelMat : darkMetalMat
    );
    slatBar.position.set(depotX, bayH - 0.08 - slat * 0.17, frontZ - 0.18);
    depotCastersGroup.add(slatBar);
  }

  // Glowing Amber & Blue Bay Jamb Pillars flanking the wide open Workshop Roller Door
  for (const side of [-1, 1]) {
    const jambX = depotX + side * (bayW / 2 + 0.26);
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.46, bayH + 0.55, 0.48), darkMetalMat);
    jamb.position.set(jambX, (bayH + 0.55) / 2, frontZ - 0.12);
    jamb.castShadow = true;
    depotCastersGroup.add(jamb);

    // Alternating glowing amber & blue beacon bands along the workshop door jambs
    for (let s = 0; s < 5; s++) {
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(0.52, 0.36, 0.54),
        s % 2 === 0 ? amberGlowMat : blueGlowMat
      );
      band.position.set(jambX, 0.55 + s * 0.85, frontZ - 0.12);
      depotCastersGroup.add(band);
    }
  }

  // Projecting Workshop Front Canopy Awning + Under-Canopy Strip Lights
  const awning = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.24, 2.7), councilBlueMat);
  awning.position.set(depotX, 5.32, frontZ - 1.35);
  awning.castShadow = true;
  depotCastersGroup.add(awning);

  const awningTrim = new THREE.Mesh(new THREE.BoxGeometry(15.3, 0.14, 0.18), amberGlowMat);
  awningTrim.position.set(depotX, 5.24, frontZ - 2.66);
  depotCastersGroup.add(awningTrim);

  for (const lx of [-4.2, 0, 4.2]) {
    const lampStrip = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.1, 0.28), warmLightMat);
    lampStrip.position.set(depotX + lx, 5.16, frontZ - 1.35);
    depotCastersGroup.add(lampStrip);
  }

  // Overhead "COUNCIL DEPOT — UPGRADES & REPAIRS" / "ALPINE COUNCIL DEPOT" Canvas Sign
  const depotSignTex = createCouncilDepotSignTexture(isAlpine, isArea51);
  const depotSignFaceMat = new THREE.MeshStandardMaterial({
    map: depotSignTex,
    roughness: 0.42,
    flatShading: true,
  });
  const depotSign = new THREE.Mesh(new THREE.BoxGeometry(14.8, 2.05, 0.42), [
    councilBlueMat,
    councilBlueMat,
    councilBlueMat,
    councilBlueMat,
    depotSignFaceMat,
    depotSignFaceMat,
  ]);
  depotSign.position.set(depotX, 6.72, frontZ - 0.22);
  depotSign.castShadow = false;
  depotCastersGroup.add(depotSign);

  // Side office window on front-left flank
  const officeGlassMat = flatMat(0x7dd3fc, 0.2, 0.25);
  const officeFrame = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.35, 0.18), councilBlueMat);
  officeFrame.position.set(depotX - 5.85, 3.25, frontZ - 0.04);
  const officePane = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.05, 0.22), officeGlassMat);
  officePane.position.set(depotX - 5.85, 3.25, frontZ - 0.06);
  depotCastersGroup.add(officeFrame, officePane);

  // Enterable Council Depot Workshop Personnel Door on front-right flank (x = depotX + 5.15, z = frontZ)
  const workshopDoorX = depotX + 5.15;
  const workshopDoorFrame = new THREE.Mesh(new THREE.BoxGeometry(1.56, 2.48, 0.22), councilBlueMat);
  workshopDoorFrame.position.set(workshopDoorX, 1.24, frontZ - 0.05);
  const workshopDoorLeaf = new THREE.Mesh(new THREE.BoxGeometry(1.26, 2.26, 0.26), darkMetalMat);
  workshopDoorLeaf.position.set(workshopDoorX, 1.16, frontZ - 0.07);
  const workshopDoorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.78, 0.29), officeGlassMat);
  workshopDoorGlass.position.set(workshopDoorX, 1.72, frontZ - 0.08);
  const workshopDoorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.07, 0.14), amberGlowMat);
  workshopDoorHandle.position.set(workshopDoorX - 0.42, 1.08, frontZ - 0.22);
  const workshopDoorLamp = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.16, 0.24), warmLightMat);
  workshopDoorLamp.position.set(workshopDoorX, 2.72, frontZ - 0.12);
  depotCastersGroup.add(
    workshopDoorFrame,
    workshopDoorLeaf,
    workshopDoorGlass,
    workshopDoorHandle,
    workshopDoorLamp
  );

  // 4. Outdoor Workshop Props (neatly tucked along left & right flanks, clear of truck driving lane!)
  const oilRedMat = flatMat(0xdc2626, 0.55, 0.25);
  const oilBlueMat = flatMat(0x2563eb, 0.55, 0.25);
  const oilAmberMat = flatMat(0xeab308, 0.55, 0.25);
  const tyreMat = flatMat(0x1f2429, 0.92);
  const binBodyMat = flatMat(0x334155, 0.8);

  // Left Flank: Metal Tool Rack + 3 Industrial Oil Drums + Stacked Spare Truck Tyres
  const rackX = depotX - 6.6;
  const rackZ = 99.6;
  for (const [px, pz] of [
    [-0.9, -0.35],
    [0.9, -0.35],
    [-0.9, 0.35],
    [0.9, 0.35],
  ]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.95, 0.1), darkMetalMat);
    leg.position.set(rackX + px, 0.98, rackZ + pz);
    depotGroundGroup.add(leg);
  }
  for (const sy of [0.45, 1.15, 1.85]) {
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.08, 0.78), rollerSteelMat);
    shelf.position.set(rackX, sy, rackZ);
    depotGroundGroup.add(shelf);
  }
  const toolbox1 = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.32, 0.36), oilRedMat);
  toolbox1.position.set(rackX - 0.42, 1.35, rackZ);
  const toolbox2 = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.28, 0.34), oilBlueMat);
  toolbox2.position.set(rackX + 0.4, 1.33, rackZ);
  depotGroundGroup.add(toolbox1, toolbox2);

  // 3 Industrial Oil Drums along left flank
  const drumSpecs: [number, number, THREE.MeshStandardMaterial][] = [
    [depotX - 6.9, 97.6, councilGreenMat],
    [depotX - 6.1, 97.2, oilAmberMat],
    [depotX - 6.8, 96.5, oilBlueMat],
  ];
  for (const [dx, dz, mat] of drumSpecs) {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 1.05, 8), mat);
    drum.position.set(dx, 0.54, dz);
    drum.castShadow = false;
    depotGroundGroup.add(drum);
  }

  // Stack of 2 spare chunky truck tyres
  for (let ty = 0; ty < 2; ty++) {
    const tyre = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.19, 6, 12), tyreMat);
    tyre.rotation.x = Math.PI / 2;
    tyre.position.set(depotX - 6.75, 0.22 + ty * 0.38, 95.1);
    depotGroundGroup.add(tyre);
  }

  // Right Flank: 3 Tidy Spare Council Wheelie Bins + Blue Air Compressor Tank
  // (tucked neatly along the outer right edge, leaving the Workshop Personnel Door approach wide open!)
  const spareBinLids = [0xdc2626, 0xfacc15, 0x16a34a];
  for (let b = 0; b < 3; b++) {
    const bx = depotX + 7.2;
    const bz = 98.4 - b * 1.05;
    const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.02, 0.62), binBodyMat);
    bodyMesh.position.set(bx, 0.52, bz);
    bodyMesh.castShadow = false;
    const lidMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 0.14, 0.68),
      flatMat(spareBinLids[b], 0.65)
    );
    lidMesh.position.set(bx, 1.08, bz);
    depotGroundGroup.add(bodyMesh, lidMesh);
  }

  // Air compressor cylinder tank on right flank
  const compTank = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 1.15, 8), oilBlueMat);
  compTank.rotation.z = Math.PI / 2;
  compTank.position.set(depotX + 7.05, 0.52, 94.8);
  compTank.castShadow = false;
  const compMotor = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.38), darkMetalMat);
  compMotor.position.set(depotX + 7.05, 0.96, 94.8);
  depotGroundGroup.add(compTank, compMotor);

  // Corner safety bollards framing the South St entrance (purely visual / far edges so truck never snags)
  for (const bx of [depotX - 7.45, depotX + 7.45]) {
    const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.95, 7), oilAmberMat);
    bollard.position.set(bx, 0.48, 84.4);
    bollard.castShadow = false;
    const bollardCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.15, 0.18, 7),
      blueGlowMat
    );
    bollardCap.position.set(bx, 0.85, 84.4);
    depotGroundGroup.add(bollard, bollardCap);
  }

  // Single clean physics box collider for the Depot Garage & Workshop building (z = 101.2..110.8)
  addStaticBox(world, depotX, 3.2, bldgZ, bldgW / 2 + 0.1, 3.2, bldgD / 2 + 0.1);

  if (isAlpine) {
    // Thick bright winter snow blanket over the Alpine Council Depot gable roof & front awning!
    const snowMat = flatMat(0xf8fafc, 0.8);
    const roofHalfW = bldgW / 2 + 0.65;
    const roofH = 2.0;
    const slopeL = Math.hypot(roofHalfW, roofH);
    const slopeA = Math.atan2(roofH, roofHalfW);
    for (const side of [-1, 1]) {
      const snowSlope = new THREE.Mesh(
        new THREE.BoxGeometry(slopeL + 0.25, 0.28, bldgD + 1.15),
        snowMat
      );
      snowSlope.position.set(depotX + side * (roofHalfW / 2), bldgH + 0.36 + roofH / 2, bldgZ);
      snowSlope.rotation.z = -side * slopeA;
      snowSlope.castShadow = true;
      depotCastersGroup.add(snowSlope);
    }
    const awningSnow = new THREE.Mesh(new THREE.BoxGeometry(15.3, 0.22, 2.75), snowMat);
    awningSnow.position.set(depotX, 5.54, frontZ - 1.35);
    depotCastersGroup.add(awningSnow);
  }

  staticGroundGroup.add(depotGroundGroup);
  staticCastersGroup.add(depotCastersGroup);

  return { center, radius };
}

/**
 * Builds "SUBURB POLICE STATION" at the South-West outer edge (center = (-38, 0, 96)),
 * mirroring the Tip Depot at (38, 0, 92) off South St (z = +76), with a centered Police HQ
 * building, enterable front lobby doorway, glowing beacon/signage, and a parked Bin Truck
 * escape bay directly outside! (The jail holding cell now lives inside the Police pocket interior.)
 */
function createPoliceStation(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  isBayside = false,
  isAlpine = false,
  isArea51 = false
): PoliceStationInfo {
  const center = new THREE.Vector3(-38, 0, 96);
  const cellBounds = { minX: -52, maxX: -44, minZ: 92, maxZ: 100 };
  const cellSpawnPos = new THREE.Vector3(-48, 0.2, 96);
  const truckOutsidePos = new THREE.Vector3(-38, 0.05, 84.5);
  const truckOutsideYaw = -Math.PI / 2;

  const polGroundGroup = new THREE.Group();
  const polCastersGroup = new THREE.Group();

  const navyMat = flatMat(isArea51 ? 0x3a423a : isBayside ? 0x0284c7 : 0x1e3a8a, 0.76);
  const royalBlueMat = flatMat(isArea51 ? 0xeab308 : isBayside ? 0x38bdf8 : 0x2563eb, 0.65);
  const whiteMat = flatMat(isArea51 ? 0x8c856f : isBayside ? 0xfaf8f2 : 0xf4f7fa, 0.82);
  const hqWallMat = flatMat(isArea51 ? 0x7b7868 : isBayside ? 0xfaf8f2 : 0xf4f7fa, 0.86, 0.02, {
    map: getCommercialWallTexture(4, 2) ?? undefined,
  });
  const slateRoofMat = flatMat(isArea51 ? 0x343a40 : isBayside ? 0x1e6091 : 0x334155, 0.84, 0.08, {
    map: getRoofTexture('corrugated', 3, 2) ?? undefined,
  });
  const concreteMat = flatMat(isBayside ? 0xdcc59b : 0x94a3b8, 0.9);
  const glassMat = flatMat(0x7dd3fc, 0.18, 0.22);
  const goldMat = flatMat(0xfacc15, 0.42, 0.35);

  // 1. Concrete Patrol Bay Driveway opening cleanly onto South St (x = -48..-28, z = 82..98)
  const bayDriveway = new THREE.Mesh(
    new THREE.BoxGeometry(20.0, 0.06, 16.4),
    flatMat(isBayside ? 0x4e5863 : 0x525a66, 0.9)
  );
  bayDriveway.position.set(-38, 0.015, 90.2);
  bayDriveway.receiveShadow = true;
  polGroundGroup.add(bayDriveway);

  // Clean centered concrete precinct apron beneath the Police Station HQ building
  const precinctApron = new THREE.Mesh(
    new THREE.BoxGeometry(22.0, 0.04, 16.0),
    flatMat(isBayside ? 0xe9d8b4 : 0xbec6d0, 0.9)
  );
  precinctApron.position.set(-38, 0.01, 104.0);
  precinctApron.receiveShadow = true;
  polGroundGroup.add(precinctApron);

  // Blue-and-white chevron entry threshold across South St bay mouth (z = 82.9)
  const chevronTex = createBlueWhiteChevronTexture(isBayside);
  const chevronMat = new THREE.MeshStandardMaterial({
    map: chevronTex,
    roughness: 0.72,
    flatShading: true,
  });
  const bayThreshold = new THREE.Mesh(new THREE.PlaneGeometry(19.0, 1.25), chevronMat);
  bayThreshold.rotation.x = -Math.PI / 2;
  bayThreshold.position.set(-38, 0.055, 82.9);
  polGroundGroup.add(bayThreshold);

  // Subtle painted parking bay box around truckOutsidePos (-38, 84.5)
  const lineMat = flatMat(0xe0f2fe, 0.78);
  for (const lz of [82.9, 86.2]) {
    const hLine = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.018, 0.16), lineMat);
    hLine.position.set(-38, 0.052, lz);
    polGroundGroup.add(hLine);
  }
  for (const lx of [-42.1, -33.9]) {
    const vLine = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.018, 3.4), lineMat);
    vLine.position.set(lx, 0.052, 84.55);
    polGroundGroup.add(vLine);
  }

  // 2. Crisp Navy-Blue & White Low-Poly Police Station HQ Building centered nicely on the lot (x = -46..-30, z = 98..110)
  const building = new THREE.Group();
  building.position.set(-38, 0, 104); // spans x in [-46..-30], z in [98..110]

  // White main structure (16m wide x 7.2m tall x 12m deep)
  const mainBody = new THREE.Mesh(new THREE.BoxGeometry(16.0, 7.2, 12.0), hqWallMat);
  mainBody.position.y = 3.6;
  mainBody.castShadow = true;
  mainBody.receiveShadow = true;
  building.add(mainBody);

  // Crisp navy-blue lower wainscoting & roof parapet fascia
  const lowerBand = new THREE.Mesh(new THREE.BoxGeometry(16.3, 2.0, 12.3), navyMat);
  lowerBand.position.y = 1.0;
  lowerBand.castShadow = true;
  lowerBand.receiveShadow = true;
  building.add(lowerBand);

  const upperFascia = new THREE.Mesh(new THREE.BoxGeometry(16.4, 1.05, 12.4), navyMat);
  upperFascia.position.y = 6.95;
  upperFascia.castShadow = true;
  building.add(upperFascia);

  const royalStripe = new THREE.Mesh(new THREE.BoxGeometry(16.46, 0.34, 12.46), royalBlueMat);
  royalStripe.position.y = 6.22;
  building.add(royalStripe);

  const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(15.4, 0.25, 11.4), slateRoofMat);
  roofDeck.position.y = 7.42;
  building.add(roofDeck);

  // Front entrance steps, double glass doors & navy portico facing North (-Z toward South St)
  const step1 = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.26, 2.2), concreteMat);
  step1.position.set(0, 0.13, -7.0);
  step1.receiveShadow = true;
  building.add(step1);

  const step2 = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.26, 1.4), concreteMat);
  step2.position.set(0, 0.39, -6.65);
  step2.receiveShadow = true;
  building.add(step2);

  const porticoAwning = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.55, 2.4), navyMat);
  porticoAwning.position.set(0, 3.85, -7.1);
  porticoAwning.castShadow = true;
  building.add(porticoAwning);

  const porticoTrim = new THREE.Mesh(new THREE.BoxGeometry(6.7, 0.18, 2.5), royalBlueMat);
  porticoTrim.position.set(0, 4.18, -7.1);
  building.add(porticoTrim);

  for (const px of [-2.85, 2.85]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 3.4, 0.38), whiteMat);
    pillar.position.set(px, 2.05, -7.95);
    pillar.castShadow = true;
    building.add(pillar);
  }

  // Entrance door frame & glass double doors
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(3.4, 3.0, 0.28), navyMat);
  doorFrame.position.set(0, 1.95, -6.06);
  const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.6, 0.32), glassMat);
  doorGlass.position.set(0, 1.95, -6.08);
  const doorDivider = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.6, 0.36), navyMat);
  doorDivider.position.set(0, 1.95, -6.08);
  building.add(doorFrame, doorGlass, doorDivider);

  // Glowing blue precinct entrance globe lamps
  const blueLampMat = new THREE.MeshStandardMaterial({
    color: 0x60a5fa,
    emissive: 0x2563eb,
    emissiveIntensity: 1.15,
    roughness: 0.25,
    flatShading: true,
  });
  for (const lx of [-2.85, 2.85]) {
    const globe = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), blueLampMat);
    globe.position.set(lx, 3.25, -8.2);
    building.add(globe);
  }

  // Precinct windows on North front, East flank, and South rear
  for (const wx of [-5.2, 5.2]) {
    for (const wy of [2.9, 4.9]) {
      const winFrame = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.45, 0.22), navyMat);
      winFrame.position.set(wx, wy, -6.06);
      const winPane = new THREE.Mesh(new THREE.BoxGeometry(2.45, 1.15, 0.26), glassMat);
      winPane.position.set(wx, wy, -6.08);
      building.add(winFrame, winPane);
    }
  }
  for (const wz of [-3.0, 3.0]) {
    for (const wy of [2.9, 4.9]) {
      const eWin = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.25, 2.6), glassMat);
      eWin.position.set(8.05, wy, wz);
      building.add(eWin);
    }
  }
  for (const wx of [-4.5, 0, 4.5]) {
    const sWin = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.3, 0.24), glassMat);
    sWin.position.set(wx, 4.7, 6.05);
    building.add(sWin);
  }

  // Prominent "SUBURB POLICE STATION" / "BAYSIDE BEACH PATROL" / "ALPINE SKI PATROL HQ" Canvas Sign on North Facade (facing South St!)
  const policeSignTex = createPoliceSignTexture(isBayside, isAlpine, isArea51);
  const policeSignFace = new THREE.MeshStandardMaterial({
    map: policeSignTex,
    roughness: 0.42,
    flatShading: true,
  });
  // Sign faces -Z (box material index 5) and +Z (index 4)
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(14.8, 2.35, 0.48), [
    navyMat,
    navyMat,
    navyMat,
    navyMat,
    policeSignFace,
    policeSignFace,
  ]);
  signBoard.position.set(0, 7.65, -6.18);
  signBoard.castShadow = false;
  building.add(signBoard);

  // Decorative gold star medallion above portico
  const starBacking = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 0.14, 12), navyMat);
  starBacking.rotation.x = Math.PI / 2;
  starBacking.position.set(0, 5.15, -6.12);
  const starCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), goldMat);
  starCore.position.set(0, 5.15, -6.24);
  building.add(starBacking, starCore);

  // Glowing Blue Roof Beacon atop a raised white/navy cupola (emissive: 0x2563eb)
  const cupola = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.1, 3.4), whiteMat);
  cupola.position.set(0, 8.05, 0);
  cupola.castShadow = true;
  building.add(cupola);

  const cupolaCap = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.28, 3.7), navyMat);
  cupolaCap.position.set(0, 8.68, 0);
  building.add(cupolaCap);

  const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 1.05, 0.42, 12), slateRoofMat);
  beaconBase.position.set(0, 9.0, 0);
  building.add(beaconBase);

  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0x3b82f6,
    emissive: 0x2563eb,
    emissiveIntensity: 1.5,
    roughness: 0.2,
    metalness: 0.1,
    flatShading: true,
  });
  const beaconDome = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.78, 1.05, 12), beaconMat);
  beaconDome.position.set(0, 9.72, 0);
  beaconDome.userData.noMerge = true;
  beaconDome.onBeforeRender = () => {
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.008);
    beaconMat.emissiveIntensity = 0.95 + pulse * 1.15;
  };
  building.add(beaconDome);

  const beaconHalo = new THREE.Mesh(
    new THREE.RingGeometry(1.1, 1.65, 20),
    new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    })
  );
  beaconHalo.rotation.x = -Math.PI / 2;
  beaconHalo.position.set(0, 8.85, 0);
  beaconHalo.userData.noMerge = true;
  building.add(beaconHalo);

  if (isAlpine) {
    // Crisp Alpine snow blanket on Police HQ roof & portico awning
    const snowMat = flatMat(0xf8fafc, 0.8);
    const hqSnow = new THREE.Mesh(new THREE.BoxGeometry(16.2, 0.3, 12.2), snowMat);
    hqSnow.position.set(0, 7.62, 0);
    building.add(hqSnow);
    const portSnow = new THREE.Mesh(new THREE.BoxGeometry(6.7, 0.22, 2.5), snowMat);
    portSnow.position.set(0, 4.35, -7.1);
    building.add(portSnow);
  }

  polCastersGroup.add(building);
  // Single clean static physics collider for the centered Police Station HQ building (x=-46..-30, z=98..110)
  addStaticBox(world, -38, 3.8, 104, 8.05, 3.8, 6.05);

  staticGroundGroup.add(polGroundGroup);
  staticCastersGroup.add(polCastersGroup);

  return {
    center,
    cellSpawnPos,
    truckOutsidePos,
    truckOutsideYaw,
    cellBounds,
  };
}

let sharedPalmBarkMatA: THREE.MeshStandardMaterial | null = null;
let sharedPalmBarkMatB: THREE.MeshStandardMaterial | null = null;
let sharedPalmFrondMats: THREE.MeshStandardMaterial[] | null = null;

function getSharedPalmMaterials(): {
  trunkMatA: THREE.MeshStandardMaterial;
  trunkMatB: THREE.MeshStandardMaterial;
  frondMats: THREE.MeshStandardMaterial[];
} {
  if (!sharedPalmBarkMatA || !sharedPalmBarkMatB || !sharedPalmFrondMats) {
    const barkTex = getTreeBarkTexture(1.5, 2.0);
    const foliageTex = getTreeFoliageTexture(2.0, 1.5);
    sharedPalmBarkMatA = flatMat(0x9c7248, 0.9, 0.02, { map: barkTex ?? undefined });
    sharedPalmBarkMatB = flatMat(0x8a613a, 0.9, 0.02, { map: barkTex ?? undefined });
    sharedPalmFrondMats = [0x2ecc71, 0x34d399, 0x22c55e, 0x4ade80].map((col) =>
      flatMat(col, 0.88, 0.02, { map: foliageTex ?? undefined })
    );
  }
  return {
    trunkMatA: sharedPalmBarkMatA,
    trunkMatB: sharedPalmBarkMatB,
    frondMats: sharedPalmFrondMats,
  };
}

/**
 * Creates a stylized low-poly coastal Palm Tree (curved segmented trunk, coconuts & arched fronds)
 * with cached procedural bark & foliage textures that batch cleanly via mergeTexturedChildren.
 */
function createPalmTree(heightScale = 1.0, leanAngle = 0): THREE.Group {
  const palm = new THREE.Group();
  const { trunkMatA, trunkMatB, frondMats } = getSharedPalmMaterials();
  const coconutMat = flatMat(0x5c3a21, 0.88);

  const segments = 5;
  const segH = 1.28 * heightScale;
  let curX = 0;
  let curY = 0;
  let tilt = 0.05;

  for (let s = 0; s < segments; s++) {
    const rBot = (0.32 - s * 0.036) * heightScale;
    const rTop = (0.28 - s * 0.036) * heightScale;
    const seg = new THREE.Mesh(
      new THREE.CylinderGeometry(rTop, rBot, segH + 0.08, 7),
      s % 2 === 0 ? trunkMatA : trunkMatB
    );
    seg.position.set(curX + Math.sin(tilt) * (segH * 0.5), curY + Math.cos(tilt) * (segH * 0.5), 0);
    seg.rotation.z = -tilt;
    seg.castShadow = true;
    seg.receiveShadow = true;
    palm.add(seg);

    curX += Math.sin(tilt) * segH;
    curY += Math.cos(tilt) * segH;
    tilt += 0.065;
  }

  // Crown cluster of 3 coconuts
  for (let c = 0; c < 3; c++) {
    const ca = (c / 3) * Math.PI * 2;
    const nut = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18 * heightScale, 0), coconutMat);
    nut.position.set(
      curX + Math.cos(ca) * 0.24 * heightScale,
      curY - 0.14 * heightScale,
      Math.sin(ca) * 0.24 * heightScale
    );
    palm.add(nut);
  }

  // 7 arched palm fronds radiating from crown
  const frondCount = 7;
  for (let f = 0; f < frondCount; f++) {
    const fa = (f / frondCount) * Math.PI * 2 + 0.3;
    const fMat = frondMats[f % frondMats.length];

    const frondPivot = new THREE.Group();
    frondPivot.position.set(curX, curY + 0.06 * heightScale, 0);
    frondPivot.rotation.y = fa;

    // Inner rising blade
    const innerBlade = new THREE.Mesh(
      new THREE.BoxGeometry(1.75 * heightScale, 0.12 * heightScale, 0.62 * heightScale),
      fMat
    );
    innerBlade.position.set(0.85 * heightScale, 0.22 * heightScale, 0);
    innerBlade.rotation.z = 0.26;
    innerBlade.castShadow = true;
    frondPivot.add(innerBlade);

    // Outer drooping tip blade
    const outerBlade = new THREE.Mesh(
      new THREE.BoxGeometry(1.65 * heightScale, 0.1 * heightScale, 0.44 * heightScale),
      fMat
    );
    outerBlade.position.set(2.25 * heightScale, -0.05 * heightScale, 0);
    outerBlade.rotation.z = -0.34;
    outerBlade.castShadow = true;
    frondPivot.add(outerBlade);

    palm.add(frondPivot);
  }

  palm.rotation.y = leanAngle;
  return palm;
}

function createCoastalSignTexture(
  title: string,
  subtitle: string,
  bg: string,
  fg: string,
  borderColor: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 176;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1024, 176);

    ctx.fillStyle = borderColor;
    ctx.fillRect(0, 0, 1024, 16);
    ctx.fillRect(0, 160, 1024, 16);

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 6;
    ctx.strokeRect(16, 22, 992, 132);

    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (subtitle) {
      drawFittedText(ctx, title, 512, 72, 914, 54, 20, '900');
      ctx.fillStyle = borderColor;
      drawFittedText(ctx, subtitle, 512, 128, 914, 28, 14, '800');
    } else {
      drawFittedText(ctx, title, 512, 90, 914, 62, 20, '900');
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Adds a glowing animated yellow & cyan Taxi Pull-In Bay marking & dual pulsing ground rings.
 */
function addGlowingTaxiBay(
  groundGroup: THREE.Group,
  center: THREE.Vector3,
  ringOuterRadius: number,
  bayLine1: string,
  bayLine2: string,
  markingOffsetX: number,
  markingOffsetZ: number,
  markingRotY = 0,
  markingW = 14.5,
  markingD = 7.2
): void {
  const bayMarkTex = createBayMarkingTexture(
    bayLine1,
    bayLine2,
    '#facc15',
    '#22d3ee',
    '#fef9c3',
    true
  );
  const bayMarkMat = new THREE.MeshBasicMaterial({
    map: bayMarkTex,
    transparent: true,
    opacity: 0.94,
  });
  const bayMarking = new THREE.Mesh(new THREE.PlaneGeometry(markingW, markingD), bayMarkMat);
  bayMarking.rotation.order = 'YXZ';
  bayMarking.rotation.x = -Math.PI / 2;
  bayMarking.rotation.y = markingRotY;
  bayMarking.position.set(center.x + markingOffsetX, 0.056, center.z + markingOffsetZ);
  groundGroup.add(bayMarking);

  const outerRingMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.84,
    side: THREE.DoubleSide,
  });
  const outerRing = new THREE.Mesh(
    new THREE.RingGeometry(ringOuterRadius - 0.85, ringOuterRadius, 36),
    outerRingMat
  );
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.set(center.x, 0.078, center.z);
  outerRing.userData.noMerge = true;

  const innerRingMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
  });
  const innerRing = new THREE.Mesh(
    new THREE.RingGeometry(ringOuterRadius - 1.5, ringOuterRadius - 0.92, 36),
    innerRingMat
  );
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.set(center.x, 0.075, center.z);
  innerRing.userData.noMerge = true;

  outerRing.onBeforeRender = () => {
    const t = performance.now() * 0.0044;
    const pulse = 0.94 + Math.sin(t) * 0.065;
    outerRing.scale.set(pulse, pulse, 1);
    innerRing.scale.set(pulse, pulse, 1);
    const wave = Math.sin(t) * 0.5 + 0.5;
    outerRingMat.opacity = 0.48 + wave * 0.44;
    innerRingMat.opacity = 0.48 + (1 - wave) * 0.44;
  };
  groundGroup.add(outerRing, innerRing);

  const innerPad = new THREE.Mesh(
    new THREE.CircleGeometry(ringOuterRadius - 1.55, 36),
    new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
    })
  );
  innerPad.rotation.x = -Math.PI / 2;
  innerPad.position.set(center.x, 0.065, center.z);
  groundGroup.add(innerPad);
}

/**
 * Builds a sleek tall white & glass terraced coastal High-Rise Upmarket Apartment Tower
 * with wrap-around balconies and a rooftop penthouse overlooking the bay.
 */
function createCoastalApartmentTower(
  x: number,
  z: number,
  floors: number,
  accentColor: number,
  world: CANNON.World,
  groundGroup: THREE.Group,
  castersGroup: THREE.Group
): void {
  const tower = new THREE.Group();
  tower.position.set(x, 0, z);

  const width = 14.6;
  const depth = 12.6;
  const floorH = 3.2;
  const mainH = floors * floorH;

  const whiteMat = flatMat(0xf8fafc, 0.72);
  const creamMat = flatMat(0xf1f5f9, 0.78);
  const glassMat = flatMat(0x5eead4, 0.18, 0.28);
  const darkGlassMat = flatMat(0x0ea5e9, 0.2, 0.25);
  const accentMat = flatMat(accentColor, 0.58);
  const woodMat = flatMat(0xc49562, 0.85);
  const shrubMat = flatMat(0x22c55e, 0.88);

  // Clean travertine plaza base beneath tower
  const basePad = new THREE.Mesh(new THREE.BoxGeometry(width + 3.0, 0.06, depth + 3.0), creamMat);
  basePad.position.set(x, 0.03, z);
  basePad.receiveShadow = true;
  groundGroup.add(basePad);

  // Ground-floor double-height lobby core
  const lobbyCore = new THREE.Mesh(new THREE.BoxGeometry(width - 1.4, floorH, depth - 1.4), darkGlassMat);
  lobbyCore.position.y = floorH / 2;
  lobbyCore.castShadow = true;
  tower.add(lobbyCore);

  // Corner concrete lobby columns
  for (const sx of [-width / 2 + 0.5, width / 2 - 0.5]) {
    for (const sz of [-depth / 2 + 0.5, depth / 2 - 0.5]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.85, floorH, 0.85), whiteMat);
      col.position.set(sx, floorH / 2, sz);
      col.castShadow = true;
      tower.add(col);
    }
  }

  // Stacked terraced residential floors with balconies & glass railings
  for (let f = 1; f < floors; f++) {
    const fy = f * floorH;
    // Subtle coastal setback on top residential floor
    const inset = f === floors - 1 ? 1.4 : 0;
    const fw = width - inset;
    const fd = depth - inset;

    // Floor slab overhang (creates crisp balcony deck all around)
    const slab = new THREE.Mesh(new THREE.BoxGeometry(fw + 1.1, 0.34, fd + 1.1), whiteMat);
    slab.position.y = fy + 0.17;
    slab.castShadow = true;
    slab.receiveShadow = true;
    tower.add(slab);

    // Accent trim ribbon beneath balcony edge
    const trim = new THREE.Mesh(new THREE.BoxGeometry(fw + 1.18, 0.14, fd + 1.18), accentMat);
    trim.position.y = fy + 0.02;
    tower.add(trim);

    // Glass living core
    const core = new THREE.Mesh(new THREE.BoxGeometry(fw - 1.2, floorH - 0.34, fd - 1.2), glassMat);
    core.position.y = fy + 0.34 + (floorH - 0.34) / 2;
    core.castShadow = true;
    tower.add(core);

    // Crisp vertical white architectural fins framing the glass facade
    for (const fx of [-fw / 2 + 0.45, 0, fw / 2 - 0.45]) {
      for (const fz of [-fd / 2 + 0.35, fd / 2 - 0.35]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.7, floorH - 0.2, 0.65), whiteMat);
        fin.position.set(fx, fy + floorH / 2, fz);
        fin.castShadow = true;
        tower.add(fin);
      }
    }

    // Balcony railing strips on South (+Z) and East (+X ocean-view!) faces
    const railS = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.9, 0.92, 0.12), darkGlassMat);
    railS.position.set(0, fy + 0.8, fd / 2 + 0.44);
    const railN = new THREE.Mesh(new THREE.BoxGeometry(fw + 0.9, 0.92, 0.12), darkGlassMat);
    railN.position.set(0, fy + 0.8, -fd / 2 - 0.44);
    const railE = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.92, fd + 0.9), darkGlassMat);
    railE.position.set(fw / 2 + 0.44, fy + 0.8, 0);
    const railW = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.92, fd + 0.9), darkGlassMat);
    railW.position.set(-fw / 2 - 0.44, fy + 0.8, 0);
    tower.add(railS, railN, railE, railW);
  }

  // Rooftop Terrace & Penthouse Suite overlooking the bay!
  const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(width - 0.2, 0.42, depth - 0.2), whiteMat);
  roofSlab.position.y = mainH + 0.21;
  roofSlab.castShadow = true;
  roofSlab.receiveShadow = true;
  tower.add(roofSlab);

  const roofDeck = new THREE.Mesh(new THREE.BoxGeometry(width - 1.2, 0.12, depth - 1.2), woodMat);
  roofDeck.position.y = mainH + 0.46;
  tower.add(roofDeck);

  // Glass penthouse pavilion set slightly west so its east terrace overlooks the turquoise ocean!
  const pentW = width * 0.56;
  const pentD = depth * 0.58;
  const pentH = 3.1;
  const penthouse = new THREE.Mesh(new THREE.BoxGeometry(pentW, pentH, pentD), glassMat);
  penthouse.position.set(-1.8, mainH + 0.5 + pentH / 2, -0.6);
  penthouse.castShadow = true;
  tower.add(penthouse);

  const pentRoof = new THREE.Mesh(new THREE.BoxGeometry(pentW + 1.6, 0.42, pentD + 1.6), whiteMat);
  pentRoof.position.set(-1.8, mainH + 0.5 + pentH + 0.21, -0.6);
  pentRoof.castShadow = true;
  tower.add(pentRoof);

  const pentTrim = new THREE.Mesh(new THREE.BoxGeometry(pentW + 1.7, 0.18, pentD + 1.7), accentMat);
  pentTrim.position.set(-1.8, mainH + 0.5 + pentH + 0.48, -0.6);
  tower.add(pentTrim);

  // Rooftop planter shrubs along the penthouse terrace edge
  for (const pz of [-3.6, 0, 3.6]) {
    const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.68, 0), shrubMat);
    bush.position.set(width / 2 - 1.6, mainH + 1.0, pz);
    tower.add(bush);
  }

  castersGroup.add(tower);
  addStaticBox(world, x, mainH / 2, z, width / 2 + 0.35, mainH / 2, depth / 2 + 0.35);
}

/**
 * Bayside Heights NW Civic Block:
 * - Bayside Muscle Gym (modern glass-front fitness center + giant rooftop dumbbell + "BAYSIDE GYM" sign)
 * - Taxi Pull-In Bay at (-38, 0, -86.5)
 * - 2 High-Rise Upmarket Coastal Apartment Towers at (-52, -124) & (-20, -124)
 */
function createBaysideGymBlock(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[]
): TaxiZoneInfo {
  const center = new THREE.Vector3(-38, 0, -86.5);
  const radius = 9.5;
  const cx = -38;

  const gymGround = new THREE.Group();
  const gymCasters = new THREE.Group();

  // Coastal lawn & bright sandstone civic esplanade
  const lawn = new THREE.Mesh(
    new THREE.BoxGeometry(61.2, 0.04, 57.2),
    flatMat(0x9ad177, 0.92)
  );
  lawn.position.set(cx, 0.012, -112);
  lawn.receiveShadow = true;
  gymGround.add(lawn);

  const plazaSlab = new THREE.Mesh(
    new THREE.BoxGeometry(54.0, 0.045, 44.0),
    flatMat(0xe9d8b4, 0.88)
  );
  plazaSlab.position.set(cx, 0.02, -114);
  plazaSlab.receiveShadow = true;
  gymGround.add(plazaSlab);

  // Wide asphalt taxi pull-in bay joining North St cleanly (x in -49..-27, z in -94..-81.5)
  const bayAsphalt = new THREE.Mesh(
    new THREE.BoxGeometry(22.0, 0.05, 13.0),
    flatMat(0x4e5863, 0.9)
  );
  bayAsphalt.position.set(cx, 0.022, -88.0);
  bayAsphalt.receiveShadow = true;
  gymGround.add(bayAsphalt);

  addGlowingTaxiBay(
    gymGround,
    center,
    5.6,
    'TAXI DROP-OFF BAY',
    'BAYSIDE MUSCLE GYM',
    0,
    -1.0,
    0,
    15.5,
    7.6
  );

  // --- Modern Glass-Front Fitness Center ("BAYSIDE GYM") centered at (-38, 0, -103) ---
  const gym = new THREE.Group();
  gym.position.set(cx, 0, -103);

  const slateMat = flatMat(0x1e293b, 0.78);
  const gymRoofMat = flatMat(0x1e293b, 0.84, 0.08, {
    map: getRoofTexture('corrugated', 4, 2) ?? undefined,
  });
  const lightWallMat = flatMat(0xf1f5f9, 0.86, 0.02, {
    map: getCommercialWallTexture(5, 2) ?? undefined,
  });
  const cyanAccentMat = flatMat(0x06b6d4, 0.45, 0.15);
  const yellowAccentMat = flatMat(0xfacc15, 0.48, 0.2);
  const glassMat = flatMat(0x38bdf8, 0.15, 0.28);
  const steelMat = flatMat(0xcbd5e1, 0.3, 0.65);
  const ironMat = flatMat(0x334155, 0.55, 0.35);

  // Main building body (22m wide x 7.4m tall x 11m deep -> z in [-108.5, -97.5])
  const mainBody = new THREE.Mesh(new THREE.BoxGeometry(22.0, 7.4, 11.0), lightWallMat);
  mainBody.position.y = 3.7;
  mainBody.castShadow = true;
  mainBody.receiveShadow = true;
  gym.add(mainBody);

  // Dark athletic side towers & overhanging fascia roof
  for (const sx of [-9.4, 9.4]) {
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(3.4, 8.1, 11.4), slateMat);
    pylon.position.set(sx, 4.05, 0);
    pylon.castShadow = true;
    gym.add(pylon);

    const glowBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 6.2, 0.32),
      new THREE.MeshStandardMaterial({
        color: 0x22d3ee,
        emissive: 0x06b6d4,
        emissiveIntensity: 0.95,
        roughness: 0.25,
        flatShading: true,
      })
    );
    glowBar.position.set(sx, 4.1, 5.75);
    gym.add(glowBar);
  }

  const roofOverhang = new THREE.Mesh(new THREE.BoxGeometry(23.4, 0.75, 13.0), gymRoofMat);
  roofOverhang.position.set(0, 7.65, 0.6);
  roofOverhang.castShadow = true;
  gym.add(roofOverhang);

  const roofStripe = new THREE.Mesh(new THREE.BoxGeometry(23.5, 0.24, 13.1), yellowAccentMat);
  roofStripe.position.set(0, 8.1, 0.6);
  gym.add(roofStripe);

  // Sweeping modern panoramic glass storefront on South front (+Z) & North rear (-Z)
  const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(15.0, 5.4, 0.26), glassMat);
  frontGlass.position.set(0, 2.9, 5.48);
  gym.add(frontGlass);

  // Crisp slate mullions dividing the glass front
  for (const mx of [-5.0, -1.8, 1.8, 5.0]) {
    const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.24, 5.5, 0.36), slateMat);
    mullion.position.set(mx, 2.9, 5.52);
    gym.add(mullion);
  }
  const midTransom = new THREE.Mesh(new THREE.BoxGeometry(15.2, 0.24, 0.36), cyanAccentMat);
  midTransom.position.set(0, 3.6, 5.52);
  gym.add(midTransom);

  // Entrance canopy above double doors
  const doorCanopy = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.32, 2.4), cyanAccentMat);
  doorCanopy.position.set(0, 3.55, 6.6);
  doorCanopy.castShadow = true;
  gym.add(doorCanopy);

  // Prominent "BAYSIDE GYM" canvas sign above the glass facade facing South (+Z)!
  const gymSignTex = createCoastalSignTexture(
    'BAYSIDE GYM',
    'MUSCLE & COASTAL FITNESS',
    '#0f172a',
    '#facc15',
    '#22d3ee'
  );
  const gymSignFace = new THREE.MeshStandardMaterial({
    map: gymSignTex,
    roughness: 0.38,
    flatShading: true,
  });
  const gymSignBoard = new THREE.Mesh(new THREE.BoxGeometry(14.6, 2.25, 0.42), [
    slateMat,
    slateMat,
    slateMat,
    slateMat,
    gymSignFace,
    gymSignFace,
  ]);
  gymSignBoard.position.set(0, 6.75, 5.85);
  gymSignBoard.castShadow = false;
  gym.add(gymSignBoard);

  // --- GIANT ROOFTOP LOW-POLY DUMBBELL SCULPTURE! ---
  const dumbbell = new THREE.Group();
  dumbbell.position.set(0, 9.7, 0.4);
  dumbbell.rotation.y = 0.14;

  // Twin steel cradle pedestals anchoring the giant dumbbell to the gym roof
  for (const px of [-3.4, 3.4]) {
    const ped = new THREE.Mesh(new THREE.BoxGeometry(0.85, 1.8, 1.3), slateMat);
    ped.position.set(px, -0.9, 0);
    ped.castShadow = true;
    dumbbell.add(ped);
  }

  // Thick chrome handle bar spanning 12.6m!
  const handleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 12.6, 10), steelMat);
  handleBar.rotation.z = Math.PI / 2;
  handleBar.castShadow = true;
  dumbbell.add(handleBar);

  // Center knurled cyan grip band
  const gripBand = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 3.8, 10), cyanAccentMat);
  gripBand.rotation.z = Math.PI / 2;
  dumbbell.add(gripBand);

  // Oversized hexagonal weight plates stacked on both ends!
  for (const side of [-1, 1]) {
    const innerPlate = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.15, 0.95, 6), ironMat);
    innerPlate.rotation.z = Math.PI / 2;
    innerPlate.position.x = side * 4.55;
    innerPlate.castShadow = true;
    dumbbell.add(innerPlate);

    const accentRing = new THREE.Mesh(
      new THREE.CylinderGeometry(1.75, 1.75, 0.99, 6),
      yellowAccentMat
    );
    accentRing.rotation.z = Math.PI / 2;
    accentRing.position.x = side * 4.55;
    dumbbell.add(accentRing);

    const outerPlate = new THREE.Mesh(new THREE.CylinderGeometry(1.72, 1.72, 0.85, 6), ironMat);
    outerPlate.rotation.z = Math.PI / 2;
    outerPlate.position.x = side * 5.65;
    outerPlate.castShadow = true;
    dumbbell.add(outerPlate);

    const capNut = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.55, 8), steelMat);
    capNut.rotation.z = Math.PI / 2;
    capNut.position.x = side * 6.35;
    dumbbell.add(capNut);
  }
  gym.add(dumbbell);

  gymCasters.add(gym);
  addStaticBox(world, cx, 3.8, -103, 11.1, 3.8, 5.6);

  // --- 2 High-Rise Upmarket Apartments in the NW North Civic rear lots ---
  createCoastalApartmentTower(-52, -124, 5, 0x14b8a6, world, gymGround, gymCasters);
  createCoastalApartmentTower(-20, -124, 6, 0x38bdf8, world, gymGround, gymCasters);

  // Coastal palms framing the Gym & Apartments plaza (destructible & solid!)
  const gymPalms: [number, number, number, number][] = [
    [-62, -88, 1.05, 0.4],
    [-14, -88, 1.08, 2.3],
    [-63, -106, 1.0, 4.1],
    [-13, -106, 1.04, 1.5],
    [-36, -128, 1.12, 3.2],
  ];
  for (const [px, pz, _sc, rot] of gymPalms) {
    destructibleSpawns.push({
      kind: 'tree',
      x: px,
      z: pz,
      yaw: rot,
      treeVariant: 'palm',
    });
  }

  staticGroundGroup.add(gymGround);
  staticCastersGroup.add(gymCasters);
  return { id: 'gym', label: 'Bayside Muscle Gym', badge: '💪', center, radius };
}

/**
 * Bayside Heights NE Civic Block:
 * - Bayside Grand Hotel (tall pastel-cream & aqua resort tower, balcony stripes, rooftop pool deck, portico, "BAYSIDE GRAND HOTEL" sign)
 * - Taxi Pull-In Bay at (38, 0, -86.5)
 * - 3rd High-Rise Upmarket Apartment Tower at (56, -124)
 */
function createBaysideHotelBlock(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[]
): TaxiZoneInfo {
  const center = new THREE.Vector3(38, 0, -86.5);
  const radius = 9.5;
  const cx = 38;

  const hotelGround = new THREE.Group();
  const hotelCasters = new THREE.Group();

  // Coastal resort lawn & travertine arrival court
  const lawn = new THREE.Mesh(
    new THREE.BoxGeometry(61.2, 0.04, 57.2),
    flatMat(0x9ad177, 0.92)
  );
  lawn.position.set(cx, 0.012, -112);
  lawn.receiveShadow = true;
  hotelGround.add(lawn);

  const resortPlaza = new THREE.Mesh(
    new THREE.BoxGeometry(56.0, 0.045, 46.0),
    flatMat(0xe9d8b4, 0.88)
  );
  resortPlaza.position.set(cx, 0.02, -114);
  resortPlaza.receiveShadow = true;
  hotelGround.add(resortPlaza);

  // Wide taxi pull-in bay joining North St cleanly (x in 27..49, z in -94..-81.5)
  const bayAsphalt = new THREE.Mesh(
    new THREE.BoxGeometry(22.0, 0.05, 13.0),
    flatMat(0x4e5863, 0.9)
  );
  bayAsphalt.position.set(cx, 0.022, -88.0);
  bayAsphalt.receiveShadow = true;
  hotelGround.add(bayAsphalt);

  addGlowingTaxiBay(
    hotelGround,
    center,
    5.6,
    'TAXI DROP-OFF BAY',
    'BAYSIDE GRAND HOTEL',
    0,
    -1.0,
    0,
    15.5,
    7.6
  );

  // --- Tall Sleek Pastel-Cream & Aqua Resort Tower (centered at x = 27, z = -116) ---
  const hotel = new THREE.Group();
  hotel.position.set(27, 0, -116);

  const creamMat = flatMat(0xfff4e0, 0.82);
  const hotelTowerWallMat = flatMat(0xfff4e0, 0.86, 0.02, {
    map: getCommercialWallTexture(5, 5) ?? undefined,
  });
  const hotelLobbyWallMat = flatMat(0xfff4e0, 0.86, 0.02, {
    map: getCommercialWallTexture(4, 2) ?? undefined,
  });
  const warmSandMat = flatMat(0xf5e1bf, 0.84);
  const aquaMat = flatMat(0x2dd4bf, 0.55);
  const deepAquaMat = flatMat(0x0f766e, 0.62);
  const glassMat = flatMat(0x67e8f9, 0.16, 0.25);
  const goldMat = flatMat(0xfbbf24, 0.4, 0.35);
  const coralMat = flatMat(0xff6b6b, 0.68);
  const deckWoodMat = flatMat(0xc89563, 0.88);
  const whiteMat = flatMat(0xffffff, 0.75);

  const towerW = 22.0;
  const towerD = 15.0;
  const towerH = 21.6;

  // Main resort tower shaft
  const towerBody = new THREE.Mesh(new THREE.BoxGeometry(towerW, towerH, towerD), hotelTowerWallMat);
  towerBody.position.y = towerH / 2;
  towerBody.castShadow = true;
  towerBody.receiveShadow = true;
  hotel.add(towerBody);

  // Crisp pastel-aqua & cream balcony stripes across 6 resort floors!
  for (let fl = 1; fl <= 6; fl++) {
    const by = fl * 3.45;
    const balconyDeck = new THREE.Mesh(
      new THREE.BoxGeometry(towerW + 1.4, 0.42, towerD + 1.4),
      fl % 2 === 0 ? aquaMat : warmSandMat
    );
    balconyDeck.position.y = by;
    balconyDeck.castShadow = true;
    hotel.add(balconyDeck);

    // Panoramic resort suite glass windows on South, North, East & West faces
    if (fl < 6) {
      const winY = by + 1.65;
      for (const wz of [towerD / 2 + 0.06, -towerD / 2 - 0.06]) {
        for (const wx of [-7.4, -2.5, 2.5, 7.4]) {
          const pane = new THREE.Mesh(new THREE.BoxGeometry(3.8, 2.0, 0.18), glassMat);
          pane.position.set(wx, winY, wz);
          hotel.add(pane);
        }
      }
      for (const wx of [towerW / 2 + 0.06, -towerW / 2 - 0.06]) {
        for (const wz of [-3.6, 3.6]) {
          const sidePane = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.0, 4.8), glassMat);
          sidePane.position.set(wx, winY, wz);
          hotel.add(sidePane);
        }
      }
    }
  }

  // Rooftop Parapet Crown + Sparkling Rooftop Infinity Pool Deck!
  const parapetH = 1.05;
  const paraN = new THREE.Mesh(new THREE.BoxGeometry(towerW + 0.6, parapetH, 0.55), aquaMat);
  paraN.position.set(0, towerH + parapetH / 2, -towerD / 2);
  const paraS = new THREE.Mesh(new THREE.BoxGeometry(towerW + 0.6, parapetH, 0.55), aquaMat);
  paraS.position.set(0, towerH + parapetH / 2, towerD / 2);
  const paraW = new THREE.Mesh(new THREE.BoxGeometry(0.55, parapetH, towerD + 0.6), aquaMat);
  paraW.position.set(-towerW / 2, towerH + parapetH / 2, 0);
  const paraE = new THREE.Mesh(new THREE.BoxGeometry(0.55, parapetH, towerD + 0.6), aquaMat);
  paraE.position.set(towerW / 2, towerH + parapetH / 2, 0);
  hotel.add(paraN, paraS, paraW, paraE);

  // Timber rooftop pool sundeck
  const poolDeck = new THREE.Mesh(
    new THREE.BoxGeometry(towerW - 1.0, 0.2, towerD - 1.0),
    deckWoodMat
  );
  poolDeck.position.y = towerH + 0.12;
  hotel.add(poolDeck);

  // Sparkling glowing turquoise rooftop pool!
  const poolBorder = new THREE.Mesh(new THREE.BoxGeometry(13.2, 0.34, 6.8), whiteMat);
  poolBorder.position.set(1.5, towerH + 0.24, 0);
  hotel.add(poolBorder);

  const poolWater = new THREE.Mesh(
    new THREE.BoxGeometry(12.2, 0.38, 5.8),
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x06b6d4,
      emissiveIntensity: 0.45,
      roughness: 0.16,
      metalness: 0.12,
      flatShading: true,
    })
  );
  poolWater.position.set(1.5, towerH + 0.28, 0);
  hotel.add(poolWater);

  // Poolside coral umbrellas & loungers on rooftop deck
  for (const lz of [-4.6, 4.6]) {
    const lounger = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.28, 0.9), whiteMat);
    lounger.position.set(-6.8, towerH + 0.38, lz);
    hotel.add(lounger);

    const uPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.3, 6), whiteMat);
    uPole.position.set(-7.6, towerH + 1.35, lz);
    const uTop = new THREE.Mesh(new THREE.ConeGeometry(1.5, 0.6, 8), coralMat);
    uTop.position.set(-7.6, towerH + 2.55, lz);
    hotel.add(uPole, uTop);
  }

  // Rooftop "BAYSIDE GRAND HOTEL" crown sign facing South (+Z)
  const hotelSignTex = createCoastalSignTexture(
    'BAYSIDE GRAND HOTEL',
    '★★★★★ BEACHFRONT RESORT & SPA',
    '#0f766e',
    '#fff8e7',
    '#facc15'
  );
  const hotelSignFace = new THREE.MeshStandardMaterial({
    map: hotelSignTex,
    roughness: 0.38,
    flatShading: true,
  });
  const crownSign = new THREE.Mesh(new THREE.BoxGeometry(17.5, 2.55, 0.48), [
    deepAquaMat,
    deepAquaMat,
    deepAquaMat,
    deepAquaMat,
    hotelSignFace,
    hotelSignFace,
  ]);
  crownSign.position.set(0, towerH + 2.25, towerD / 2 - 0.3);
  crownSign.castShadow = false;
  hotel.add(crownSign);

  hotelCasters.add(hotel);
  addStaticBox(world, 27, towerH / 2, -116, towerW / 2 + 0.3, towerH / 2, towerD / 2 + 0.3);

  // --- Grand 2-Story Resort Lobby & Portico directly facing the (38, 0, -86.5) Taxi Bay! ---
  const lobby = new THREE.Group();
  lobby.position.set(35, 0, -103.5);

  const lobbyBody = new THREE.Mesh(new THREE.BoxGeometry(18.0, 6.2, 9.6), hotelLobbyWallMat);
  lobbyBody.position.y = 3.1;
  lobbyBody.castShadow = true;
  lobbyBody.receiveShadow = true;
  lobby.add(lobbyBody);

  const lobbyTrim = new THREE.Mesh(new THREE.BoxGeometry(18.5, 0.65, 10.1), aquaMat);
  lobbyTrim.position.y = 6.25;
  lobby.add(lobbyTrim);

  // Wide glass resort foyer doors facing South (+Z)
  const foyerGlass = new THREE.Mesh(new THREE.BoxGeometry(9.2, 3.8, 0.26), glassMat);
  foyerGlass.position.set(3.0, 1.95, 4.82);
  lobby.add(foyerGlass);

  // Covered Grand Portico Canopy projecting toward the taxi pull-in bay (aligned at x = 38 => local x = +3)
  const porticoRoof = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.72, 5.2), creamMat);
  porticoRoof.position.set(3.0, 4.85, 7.2);
  porticoRoof.castShadow = true;
  lobby.add(porticoRoof);

  const porticoStripe = new THREE.Mesh(new THREE.BoxGeometry(12.4, 0.26, 5.35), aquaMat);
  porticoStripe.position.set(3.0, 5.32, 7.2);
  lobby.add(porticoStripe);

  for (const px of [-2.4, 8.4]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, 4.6, 8), creamMat);
    col.position.set(px, 2.3, 9.3);
    col.castShadow = true;
    lobby.add(col);

    const colRing = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.35, 8), goldMat);
    colRing.position.set(px, 4.35, 9.3);
    lobby.add(colRing);
  }

  // Portico "BAYSIDE GRAND HOTEL" front marquee sign right above the taxi drop-off!
  const porticoSign = new THREE.Mesh(new THREE.BoxGeometry(11.6, 1.75, 0.36), [
    deepAquaMat,
    deepAquaMat,
    deepAquaMat,
    deepAquaMat,
    hotelSignFace,
    hotelSignFace,
  ]);
  porticoSign.position.set(3.0, 5.85, 9.75);
  porticoSign.castShadow = false;
  lobby.add(porticoSign);

  hotelCasters.add(lobby);
  addStaticBox(world, 35, 3.1, -103.5, 9.1, 3.1, 4.9);

  // --- 3rd High-Rise Upmarket Apartment Tower at (56, -124) ---
  createCoastalApartmentTower(56, -124, 6, 0xfb7185, world, hotelGround, hotelCasters);

  // Tropical palms framing the Grand Hotel arrival court (destructible & solid!)
  const hotelPalms: [number, number, number, number][] = [
    [12, -90, 1.12, 0.8],
    [64, -90, 1.06, 2.9],
    [12, -134, 1.08, 4.5],
    [43, -134, 1.1, 1.6],
    [64, -104, 1.02, 5.1],
  ];
  for (const [px, pz, _sc, rot] of hotelPalms) {
    destructibleSpawns.push({
      kind: 'tree',
      x: px,
      z: pz,
      yaw: rot,
      treeVariant: 'palm',
    });
  }

  staticGroundGroup.add(hotelGround);
  staticCastersGroup.add(hotelCasters);
  return { id: 'hotel', label: 'Bayside Grand Hotel', badge: '🏨', center, radius };
}

/**
 * Builds Bayside Heights' signature East Beachfront Esplanade & Drivable Sloped Ocean:
 * - Beachside Cafe (taxi bay at (82, 0, -28)) & Sunset Beach Bar (taxi bay at (82, 0, 32))
 * - 3 Destructible & Doc-Ock Grabbable Lifeguard Towers at x = 99, z = -46, +12, +56
 * - Lifeguard Safe Beach Zone at (103, 0, 12), r = 9.0 with pulsing orange-and-white ring
 * - 5 Soft Sand Traps along the golden beach (x ≈ 101..110, clear of Lifeguard Safe Zone)
 * - Open shoreline (NO barrier!) sloping smoothly into a sunlit sandy seabed (x = 112..164, y = 0..-5.4)
 *   with underwater rocks & coral tufts beneath a translucent turquoise animated ocean plane!
 */
function createBaysideOceanfront(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[]
): {
  lifeguardZone: TipZoneInfo;
  cafeZone: TaxiZoneInfo;
  barZone: TaxiZoneInfo;
  ocean: OceanInfo;
  sandTraps: SandTrapZone[];
} {
  const coastGround = new THREE.Group();
  const coastCasters = new THREE.Group();

  const ocean: OceanInfo = {
    enabled: true,
    shoreX: 112,
    deepStartX: 164,
    maxDepth: 5.4,
    waterSurfaceY: 0.05,
  };

  // Sandy coastal verge strip between East Ave outer kerb (x=83.4) and boardwalk (x=87.5)
  const vergeSand = new THREE.Mesh(
    new THREE.BoxGeometry(4.4, 0.03, 246),
    flatMat(0xefe1b2, 0.94)
  );
  vergeSand.position.set(85.5, 0.004, -36);
  vergeSand.receiveShadow = true;
  coastGround.add(vergeSand);

  // Golden sandy beach strip (x = 94..112, stopping cleanly at shoreline x = 112!)
  const beachSandMat = flatMat(0xf4d58d, 0.94);
  const beachStrip = new THREE.Mesh(new THREE.PlaneGeometry(18.2, 720), beachSandMat);
  beachStrip.rotation.x = -Math.PI / 2;
  beachStrip.position.set(103.0, -0.005, 0);
  beachStrip.receiveShadow = true;
  coastGround.add(beachStrip);

  // Warm wet-sand tidal strip along the water's edge (x = 109.4..112.1)
  const wetSand = new THREE.Mesh(
    new THREE.PlaneGeometry(2.7, 720),
    flatMat(0xdab872, 0.78)
  );
  wetSand.rotation.x = -Math.PI / 2;
  wetSand.position.set(110.75, -0.002, 0);
  wetSand.receiveShadow = true;
  coastGround.add(wetSand);

  // --- Visual Sloped Sandy Seabed matching physics ramp (x = 112..164, y = 0..-5.4) ---
  const slopeDx = ocean.deepStartX - ocean.shoreX; // 52
  const slopeDy = -ocean.maxDepth; // -5.4
  const slopeLen = Math.hypot(slopeDx, slopeDy);
  const slopeTheta = Math.atan2(slopeDy, slopeDx);

  const slopedSeabedGroup = new THREE.Group();
  slopedSeabedGroup.position.set(
    (ocean.shoreX + ocean.deepStartX) / 2,
    slopeDy / 2,
    0
  );
  slopedSeabedGroup.rotation.z = slopeTheta;

  const slopedSeabedMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(slopeLen + 0.2, 720),
    flatMat(0xd9bd82, 0.94)
  );
  slopedSeabedMesh.rotation.x = -Math.PI / 2;
  slopedSeabedMesh.receiveShadow = true;
  slopedSeabedGroup.add(slopedSeabedMesh);
  coastGround.add(slopedSeabedGroup);

  // Deep ocean sandy seabed flat mesh (x = 163.5..268, y = -5.4)
  const deepSeabedMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(106, 720),
    flatMat(0xc8aa6d, 0.96)
  );
  deepSeabedMesh.rotation.x = -Math.PI / 2;
  deepSeabedMesh.position.set(216.5, -ocean.maxDepth, 0);
  deepSeabedMesh.receiveShadow = true;
  coastGround.add(deepSeabedMesh);

  // Helper to compute exact seabed height at any x > shoreX for rocks & coral placement
  const getSeabedY = (x: number): number => {
    const t = Math.min(1, Math.max(0, (x - ocean.shoreX) / (ocean.deepStartX - ocean.shoreX)));
    return -t * ocean.maxDepth;
  };

  // --- Low-Poly Underwater Rocks, Coral Reef Tufts & Seaweed Kelp along the Sloped Seabed ---
  const rockMatA = flatMat(0x7c8691, 0.92);
  const rockMatB = flatMat(0x9a8f7a, 0.92);
  const coralColors = [0xff6b8b, 0xff9f43, 0x2dd4bf, 0xc084fc, 0xfacc15];
  const kelpMat = flatMat(0x16a34a, 0.86);

  const reefClusters: [number, number, number][] = [
    [124, -128, 1.0],
    [136, -96, 1.2],
    [152, -112, 1.35],
    [128, -64, 0.95],
    [146, -48, 1.3],
    [168, -72, 1.5],
    [132, -22, 1.1],
    [156, -14, 1.25],
    [125, 6, 0.9],
    [144, 18, 1.35],
    [172, 8, 1.45],
    [130, 44, 1.05],
    [154, 52, 1.3],
    [178, 42, 1.5],
    [136, 86, 1.15],
    [162, 92, 1.4],
    [182, -28, 1.55],
    [184, -124, 1.4],
  ];
  for (let i = 0; i < reefClusters.length; i++) {
    const [rx, rz, sc] = reefClusters[i];
    const ry = getSeabedY(rx);

    // Low-poly seabed boulder
    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.95 * sc, 0),
      i % 2 === 0 ? rockMatA : rockMatB
    );
    rock.position.set(rx, ry + 0.35 * sc, rz);
    rock.scale.set(1.3, 0.68, 1.15);
    rock.rotation.set(i * 0.4, i * 1.1, 0);
    coastGround.add(rock);

    // Clustered coral branches sprouting beside the rock
    const coralMat = flatMat(coralColors[i % coralColors.length], 0.78);
    for (let b = 0; b < 3; b++) {
      const ang = (b / 3) * Math.PI * 2 + i * 0.5;
      const tuft = new THREE.Mesh(
        new THREE.ConeGeometry(0.28 * sc, 0.95 * sc, 5),
        coralMat
      );
      tuft.position.set(
        rx + Math.cos(ang) * 0.85 * sc,
        ry + 0.45 * sc,
        rz + Math.sin(ang) * 0.85 * sc
      );
      tuft.rotation.z = (b - 1) * 0.28;
      tuft.rotation.x = (b % 2 === 0 ? 1 : -1) * 0.22;
      coastGround.add(tuft);
    }

    // Tall kelp fronds in deeper water (x > 135)
    if (rx > 135) {
      for (let k = 0; k < 2; k++) {
        const blade = new THREE.Mesh(
          new THREE.BoxGeometry(0.18 * sc, 1.8 * sc, 0.45 * sc),
          kelpMat
        );
        blade.position.set(rx - 0.9 + k * 1.4, ry + 0.9 * sc, rz + 0.8 - k * 1.2);
        blade.rotation.set(0.12 * (k === 0 ? 1 : -1), i + k, 0.16);
        coastGround.add(blade);
      }
    }
  }

  // --- Shimmering Translucent Turquoise Ocean Surface Plane at y = 0.05 (x = 112..260) ---
  const oceanTex = getWaterRippleTexture(12, 46);
  const oceanMat = new THREE.MeshStandardMaterial({
    color: oceanTex ? 0x45e8e2 : 0x22d3ee,
    map: oceanTex,
    roughness: 0.18,
    metalness: 0.14,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const oceanMesh = new THREE.Mesh(new THREE.PlaneGeometry(148, 720), oceanMat);
  oceanMesh.rotation.x = -Math.PI / 2;
  oceanMesh.position.set(186, ocean.waterSurfaceY, 0);
  oceanMesh.receiveShadow = true;
  oceanMesh.userData.noMerge = true;
  if (oceanTex) {
    oceanMesh.onBeforeRender = () => {
      const t = performance.now() * 0.00014;
      oceanTex.offset.set(Math.sin(t * 2.0) * 0.08 - t * 0.55, t * 0.35);
    };
  }
  coastGround.add(oceanMesh);

  // Animated gentle white seafoam surf ribbon along open shoreline (x = 112.6, y = 0.068)
  const foamMat = new THREE.MeshBasicMaterial({
    color: 0xf0fdff,
    transparent: true,
    opacity: 0.74,
    side: THREE.DoubleSide,
  });
  const foamStrip = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 720), foamMat);
  foamStrip.rotation.x = -Math.PI / 2;
  foamStrip.position.set(112.6, ocean.waterSurfaceY + 0.018, 0);
  foamStrip.userData.noMerge = true;
  foamStrip.onBeforeRender = () => {
    const t = performance.now() * 0.0022;
    foamStrip.position.x = 112.6 + Math.sin(t) * 0.55;
    foamMat.opacity = 0.52 + (Math.sin(t * 1.4) * 0.5 + 0.5) * 0.32;
  };
  coastGround.add(foamStrip);

  // --- Charming Wooden Beach Boardwalk (x = 87.5..94.0, z = -156..+86) ---
  const deckWoodMat = flatMat(0xc89563, 0.88);
  const railWoodMat = flatMat(0x9e6f45, 0.9);
  const plankAccentMat = flatMat(0xbd8958, 0.9);
  const bwLen = 244;
  const bwCenterZ = -35;

  const boardwalkDeck = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.14, bwLen), deckWoodMat);
  boardwalkDeck.position.set(90.75, 0.07, bwCenterZ);
  boardwalkDeck.receiveShadow = true;
  coastGround.add(boardwalkDeck);

  for (const bx of [87.6, 93.9]) {
    const edgeBeam = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.2, bwLen), railWoodMat);
    edgeBeam.position.set(bx, 0.1, bwCenterZ);
    edgeBeam.receiveShadow = true;
    coastGround.add(edgeBeam);
  }

  for (let pz = -154; pz <= 84; pz += 4.0) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.03, 0.55), plankAccentMat);
    slat.position.set(90.75, 0.145, pz);
    slat.receiveShadow = true;
    coastGround.add(slat);
  }

  // Short rustic boardwalk timber bollards along ocean edge (leaving Cafe, Bar & beach gaps wide open!)
  for (let pz = -148; pz <= 76; pz += 14) {
    if (Math.abs(pz) % 28 < 6) continue;
    if (pz >= -38 && pz <= -18) continue; // Beachside Cafe deck
    if (pz >= 22 && pz <= 42) continue; // Sunset Beach Bar deck
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.95, 6), railWoodMat);
    post.position.set(93.85, 0.52, pz);
    post.castShadow = false;
    coastGround.add(post);
  }

  // --- Beachside Cafe (East Esplanade, taxi bay at (82, 0, -28), radius 8.5) ---
  const cafeCenter = new THREE.Vector3(82, 0, -28);
  const cafeZone: TaxiZoneInfo = {
    id: 'cafe',
    label: 'Beachside Cafe',
    badge: '☕',
    center: cafeCenter,
    radius: 8.5,
  };

  // Paved pull-in taxi bay pad joining East Ave cleanly
  const cafeBayPad = new THREE.Mesh(
    new THREE.BoxGeometry(6.4, 0.05, 14.0),
    flatMat(0x47505c, 0.9)
  );
  cafeBayPad.position.set(84.7, 0.024, -28);
  cafeBayPad.receiveShadow = true;
  coastGround.add(cafeBayPad);

  addGlowingTaxiBay(
    coastGround,
    cafeCenter,
    4.6,
    'TAXI BAY',
    'BEACHSIDE CAFE',
    2.2,
    0,
    Math.PI / 2,
    11.5,
    5.2
  );

  // Expanded coastal wooden terrace deck for Beachside Cafe
  const cafeDeck = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.18, 16.4), deckWoodMat);
  cafeDeck.position.set(93.8, 0.09, -28);
  cafeDeck.receiveShadow = true;
  coastGround.add(cafeDeck);

  // Charming Coral & White Beachside Cafe pavilion at (92.4, 0.18, -28)
  const cafeGroup = new THREE.Group();
  cafeGroup.position.set(92.4, 0.18, -28);
  const cafeCoralMat = flatMat(0xff7b6b, 0.78);
  const cafeWhiteMat = flatMat(0xfffaf3, 0.82);
  const cafeWallMat = flatMat(0xfffaf3, 0.86, 0.02, {
    map: getCommercialWallTexture(3, 1.5) ?? undefined,
  });
  const cafeRoofMat = flatMat(0xff7b6b, 0.84, 0.06, {
    map: getRoofTexture('corrugated', 2, 3) ?? undefined,
  });
  const cafeAquaMat = flatMat(0x2dd4bf, 0.68);
  const cafeDarkMat = flatMat(0x2d3748, 0.78);
  const cafeGlassMat = flatMat(0x7dd3fc, 0.18, 0.22);

  const cafeBody = new THREE.Mesh(new THREE.BoxGeometry(6.0, 4.2, 10.0), cafeWallMat);
  cafeBody.position.y = 2.1;
  cafeBody.castShadow = true;
  cafeBody.receiveShadow = true;
  cafeGroup.add(cafeBody);

  // Coral lower wainscot & coastal roof cornice
  const cafeBaseBand = new THREE.Mesh(new THREE.BoxGeometry(6.14, 1.35, 10.14), cafeCoralMat);
  cafeBaseBand.position.y = 0.68;
  cafeGroup.add(cafeBaseBand);

  const cafeRoof = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.55, 10.6), cafeRoofMat);
  cafeRoof.position.y = 4.45;
  cafeRoof.castShadow = true;
  cafeGroup.add(cafeRoof);

  const cafeTrim = new THREE.Mesh(new THREE.BoxGeometry(6.72, 0.22, 10.72), cafeAquaMat);
  cafeTrim.position.y = 4.82;
  cafeGroup.add(cafeTrim);

  // Striped coral & white awnings on West (road-facing) & East (ocean-facing) sides
  for (const side of [-1, 1]) {
    for (let s = 0; s < 5; s++) {
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 0.16, 1.85),
        s % 2 === 0 ? cafeCoralMat : cafeWhiteMat
      );
      strip.position.set(side * 3.85, 2.95, -3.7 + s * 1.85);
      strip.rotation.z = side * -0.26;
      strip.castShadow = true;
      cafeGroup.add(strip);
    }
    const winMesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.7, 7.6), cafeGlassMat);
    winMesh.position.set(side * 3.04, 2.15, 0);
    cafeGroup.add(winMesh);
  }

  // Prominent "BEACHSIDE CAFE" canvas sign facing West (-X) toward East Ave & Taxi Bay!
  const cafeSignTex = createCoastalSignTexture(
    'BEACHSIDE CAFE',
    'ESPRESSO • BRUNCH • GELATO',
    '#ff7b6b',
    '#ffffff',
    '#fef08a'
  );
  const cafeSignFace = new THREE.MeshStandardMaterial({
    map: cafeSignTex,
    roughness: 0.42,
    flatShading: true,
  });
  // BoxGeometry +X is index 0, -X is index 1
  const cafeSignBoard = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.55, 8.6), [
    cafeSignFace,
    cafeSignFace,
    cafeDarkMat,
    cafeDarkMat,
    cafeDarkMat,
    cafeDarkMat,
  ]);
  cafeSignBoard.position.set(-3.12, 4.95, 0);
  cafeSignBoard.castShadow = false;
  cafeGroup.add(cafeSignBoard);

  // Outdoor bistro tables & striped patio umbrellas on the oceanfront terrace (x = +4.8 local => world x = 97.2)
  const poleWhiteMat = flatMat(0xf8fafc, 0.6);
  for (const [tz, col] of [
    [-5.4, 0xff7b6b],
    [0, 0x2dd4bf],
    [5.4, 0xfbbf24],
  ] as [number, number][]) {
    const tTop = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.08, 10), cafeWhiteMat);
    tTop.position.set(4.8, 0.84, tz);
    tTop.castShadow = true;
    const tLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.14, 0.84, 6), cafeDarkMat);
    tLeg.position.set(4.8, 0.42, tz);
    const uPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.5, 6), poleWhiteMat);
    uPole.position.set(4.8, 1.25, tz);
    const uCanopy = new THREE.Mesh(new THREE.ConeGeometry(1.55, 0.58, 8), flatMat(col, 0.72));
    uCanopy.position.set(4.8, 2.55, tz);
    uCanopy.castShadow = true;
    const uStripe = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.38, 8), cafeWhiteMat);
    uStripe.position.set(4.8, 2.68, tz);
    cafeGroup.add(tTop, tLeg, uPole, uCanopy, uStripe);

    // Pair of bistro chairs flanking each table
    for (const czOff of [-0.95, 0.95]) {
      const chair = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.46, 0.48), cafeAquaMat);
      chair.position.set(4.8, 0.25, tz + czOff);
      cafeGroup.add(chair);
    }
  }

  coastCasters.add(cafeGroup);
  addStaticBox(world, 92.4, 2.2, -28, 3.15, 2.2, 5.1);

  // --- Sunset Beach Tavern (East Esplanade, taxi bay at (82, 0, 32), radius 8.5) ---
  const barCenter = new THREE.Vector3(82, 0, 32);
  const barZone: TaxiZoneInfo = {
    id: 'bar',
    label: 'Sunset Beach Tavern',
    badge: '🍹',
    center: barCenter,
    radius: 8.5,
  };

  // Paved pull-in taxi bay pad joining East Ave cleanly
  const barBayPad = new THREE.Mesh(
    new THREE.BoxGeometry(6.4, 0.05, 14.0),
    flatMat(0x47505c, 0.9)
  );
  barBayPad.position.set(84.7, 0.024, 32);
  barBayPad.receiveShadow = true;
  coastGround.add(barBayPad);

  addGlowingTaxiBay(
    coastGround,
    barCenter,
    4.6,
    'TAXI BAY',
    'SUNSET BEACH TAVERN',
    2.2,
    0,
    Math.PI / 2,
    11.5,
    5.2
  );

  // Expanded wooden coastal tavern deck for Sunset Beach Tavern
  const barDeck = new THREE.Mesh(new THREE.BoxGeometry(11.6, 0.18, 17.2), deckWoodMat);
  barDeck.position.set(93.8, 0.09, 32);
  barDeck.receiveShadow = true;
  coastGround.add(barDeck);

  // Stylish Coastal Beach-Tavern Facade at (92.4, 0.18, 32)
  // - Timber & whitewashed surf-shack walls with an OPEN West front doorway (zero blocking bar counter!)
  // - Crisp full-width "SUNSET BEACH TAVERN" neon fascia signboard cleanly BELOW the raised pitched roof!
  // - Warm hanging veranda lanterns & North/South/East patio tables & stools!
  const barGroup = new THREE.Group();
  barGroup.position.set(92.4, 0.18, 32);
  const whitewashMat = flatMat(0xfaf4e8, 0.88, 0.02, {
    map: getHouseWallTexture('weatherboard', 3, 1.5) ?? undefined,
  });
  const timberSidingMat = flatMat(0x9c6638, 0.86);
  const darkWoodMat = flatMat(0x523420, 0.86);
  const bambooMat = flatMat(0xb68248, 0.86);
  const roofShingleMatA = flatMat(0xd9a857, 0.88, 0.02, {
    map: getRoofTexture('shingle', 0.55, 0.55) ?? undefined,
  });
  const roofShingleMatB = flatMat(0xc48f3e, 0.9);
  const tavernInteriorMat = flatMat(0x2a1810, 0.92);
  const warmWindowGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffe49e,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.95,
    roughness: 0.25,
    flatShading: true,
  });
  const lanternGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfff3b0,
    emissive: 0xffb703,
    emissiveIntensity: 1.55,
    roughness: 0.2,
    flatShading: true,
  });
  const neonTurquoiseMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: 0x06b6d4,
    emissiveIntensity: 1.35,
    roughness: 0.22,
    flatShading: true,
  });
  const neonCoralMat = new THREE.MeshStandardMaterial({
    color: 0xff6b8b,
    emissive: 0xf43f5e,
    emissiveIntensity: 1.35,
    roughness: 0.22,
    flatShading: true,
  });

  // Main whitewashed surf-shack building core (x in -2.8..+2.8, z in -5.0..+5.0, height 3.85m)
  const tavernWalls = new THREE.Mesh(new THREE.BoxGeometry(5.6, 3.85, 10.0), whitewashMat);
  tavernWalls.position.y = 1.925;
  tavernWalls.castShadow = true;
  tavernWalls.receiveShadow = true;
  barGroup.add(tavernWalls);

  // Warm coastal timber wainscoting along East, North, South, and West flanks (split cleanly for front doorway!)
  const eastDado = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.35, 10.16), timberSidingMat);
  eastDado.position.set(2.8, 0.675, 0);
  barGroup.add(eastDado);

  for (const sideZ of [-1, 1]) {
    const endDado = new THREE.Mesh(new THREE.BoxGeometry(5.76, 1.35, 0.16), timberSidingMat);
    endDado.position.set(0, 0.675, sideZ * 5.0);
    barGroup.add(endDado);

    // West front wainscoting flanks (leaves z in -1.25..+1.25 completely open for front doorway!)
    const westFlankDado = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.35, 3.75), timberSidingMat);
    westFlankDado.position.set(-2.8, 0.675, sideZ * 3.125);
    barGroup.add(westFlankDado);
  }

  // Timber corner trim pilasters
  for (const cx of [-2.82, 2.82]) {
    for (const cz of [-5.02, 5.02]) {
      const pilaster = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.9, 0.24), darkWoodMat);
      pilaster.position.set(cx, 1.95, cz);
      barGroup.add(pilaster);
    }
  }

  // Proper Open Front Tavern Doorway facing West (-X toward East Ave & Welcome Mat!)
  const doorArchFrame = new THREE.Mesh(new THREE.BoxGeometry(0.24, 2.75, 2.46), darkWoodMat);
  doorArchFrame.position.set(-2.8, 1.375, 0);
  barGroup.add(doorArchFrame);

  const doorOpening = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.52, 2.04), tavernInteriorMat);
  doorOpening.position.set(-2.82, 1.26, 0);
  barGroup.add(doorOpening);

  const interiorHeaderGlow = new THREE.Mesh(
    new THREE.BoxGeometry(0.3, 0.18, 1.85),
    warmWindowGlowMat
  );
  interiorHeaderGlow.position.set(-2.82, 2.34, 0);
  barGroup.add(interiorHeaderGlow);

  // Pair of coastal timber-and-glass double tavern doors swung cleanly open to the sides
  for (const sideZ of [-1, 1]) {
    const openDoor = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.36, 0.84), timberSidingMat);
    openDoor.position.set(-3.16, 1.2, sideZ * 1.18);
    openDoor.rotation.y = sideZ * 0.42;
    barGroup.add(openDoor);

    const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.92, 0.56), warmWindowGlowMat);
    doorGlass.position.set(-3.16, 1.65, sideZ * 1.18);
    doorGlass.rotation.y = sideZ * 0.42;
    barGroup.add(doorGlass);
  }

  // Flanking glowing coastal tavern windows with timber shutters & planter sills on West front
  for (const wz of [-3.15, 3.15]) {
    const winFrame = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.55, 2.25), darkWoodMat);
    winFrame.position.set(-2.82, 2.15, wz);
    const winPane = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.28, 1.95), warmWindowGlowMat);
    winPane.position.set(-2.84, 2.15, wz);
    const winMullion = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.28, 0.1), darkWoodMat);
    winMullion.position.set(-2.84, 2.15, wz);
    const winSill = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.14, 2.45), timberSidingMat);
    winSill.position.set(-2.9, 1.34, wz);
    barGroup.add(winFrame, winPane, winMullion, winSill);
  }

  // Front West Veranda Timber Posts (framing the wide open entrance walkway!) & Eave Beam
  for (const pz of [-4.75, -1.85, 1.85, 4.75]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.65, 0.2), bambooMat);
    post.position.set(-3.95, 1.825, pz);
    post.castShadow = true;
    barGroup.add(post);
  }
  const verandaBeam = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 10.2), darkWoodMat);
  verandaBeam.position.set(-3.95, 3.62, 0);
  barGroup.add(verandaBeam);

  // Sloped front porch awning roof connecting cleanly below the main fascia signboard
  const porchRoof = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.14, 10.4), roofShingleMatB);
  porchRoof.position.set(-3.42, 3.74, 0);
  porchRoof.rotation.z = 0.16;
  porchRoof.castShadow = true;
  barGroup.add(porchRoof);

  // 4 Warm Hanging Veranda Lanterns glowing cleanly under the front overhang!
  for (const lz of [-3.6, -1.35, 1.35, 3.6]) {
    const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.42, 5), darkWoodMat);
    cord.position.set(-3.68, 3.42, lz);
    const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.14, 6), darkWoodMat);
    lanternCap.position.set(-3.68, 3.22, lz);
    const lanternBulb = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), lanternGlowMat);
    lanternBulb.position.set(-3.68, 3.04, lz);
    barGroup.add(cord, lanternCap, lanternBulb);
  }

  // Crisp Full-Width "SUNSET BEACH TAVERN" Neon Fascia Signboard (y = 3.55..4.85, ZERO roof clipping!)
  const fasciaBacking = new THREE.Mesh(new THREE.BoxGeometry(5.88, 1.15, 10.24), darkWoodMat);
  fasciaBacking.position.set(0, 4.38, 0);
  fasciaBacking.castShadow = true;
  barGroup.add(fasciaBacking);

  const barSignTex = createCoastalSignTexture(
    'SUNSET BEACH TAVERN',
    'COASTAL TAVERN • COLD DRINKS & GRUB',
    '#1e1b4b',
    '#ff6b8b',
    '#22d3ee'
  );
  const barSignFace = new THREE.MeshStandardMaterial({
    map: barSignTex,
    roughness: 0.35,
    emissive: 0x3b0764,
    emissiveIntensity: 0.42,
    flatShading: true,
  });
  const barSignBoard = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.26, 9.6), [
    barSignFace,
    barSignFace,
    darkWoodMat,
    darkWoodMat,
    darkWoodMat,
    darkWoodMat,
  ]);
  barSignBoard.position.set(-3.04, 4.24, 0);
  barSignBoard.castShadow = false;
  barGroup.add(barSignBoard);

  // Glowing Neon Turquoise & Coral Fascia Strips framing the signboard cleanly
  const neonSignTop = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 9.85), neonTurquoiseMat);
  neonSignTop.position.set(-3.16, 4.92, 0);
  const neonSignBot = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 9.85), neonCoralMat);
  neonSignBot.position.set(-3.16, 3.56, 0);
  barGroup.add(neonSignTop, neonSignBot);

  for (const bz of [-5.14, 5.14]) {
    const neonSide = new THREE.Mesh(new THREE.BoxGeometry(5.96, 0.14, 0.14), neonTurquoiseMat);
    neonSide.position.set(0, 4.92, bz);
    barGroup.add(neonSide);
  }

  // Raised Pitched Tropical Coastal Roof sitting CLEANLY ABOVE the signboard (starts at y = 4.98 -> peak y = 6.78!)
  const roofHalfX = 4.25;
  const roofRise = 1.82;
  const roofLenZ = 11.4;
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-roofHalfX, 0);
  roofShape.lineTo(roofHalfX, 0);
  roofShape.lineTo(0, roofRise);
  roofShape.closePath();
  const pitchedRoofGeo = new THREE.ExtrudeGeometry(roofShape, {
    depth: roofLenZ,
    bevelEnabled: false,
  });
  pitchedRoofGeo.translate(0, 0, -roofLenZ / 2);
  const pitchedRoof = new THREE.Mesh(pitchedRoofGeo, roofShingleMatA);
  pitchedRoof.position.set(0, 4.98, 0);
  pitchedRoof.castShadow = true;
  pitchedRoof.receiveShadow = true;
  barGroup.add(pitchedRoof);

  // Layered tropical eave skirt & dark timber ridge cap beam above the pitched roof
  const roofEaveSkirt = new THREE.Mesh(
    new THREE.BoxGeometry(roofHalfX * 2 + 0.18, 0.2, roofLenZ + 0.18),
    roofShingleMatB
  );
  roofEaveSkirt.position.set(0, 5.04, 0);
  barGroup.add(roofEaveSkirt);

  const roofRidge = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.24, roofLenZ + 0.35), darkWoodMat);
  roofRidge.position.set(0, 4.98 + roofRise + 0.04, 0);
  barGroup.add(roofRidge);

  // East (Oceanfront) Outdoor Tiki Counter & Colorful Bar Stools facing the beach!
  const oceanBarCounter = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.05, 8.2), bambooMat);
  oceanBarCounter.position.set(3.2, 0.525, 0);
  oceanBarCounter.castShadow = true;
  const oceanBarTop = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.14, 8.5), darkWoodMat);
  oceanBarTop.position.set(3.25, 1.1, 0);
  const oceanBarNeon = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 8.2), neonCoralMat);
  oceanBarNeon.position.set(3.62, 0.98, 0);
  barGroup.add(oceanBarCounter, oceanBarTop, oceanBarNeon);

  const stoolColors = [0xff6b8b, 0x22d3ee, 0xfacc15, 0x34d399];
  for (let s = 0; s < 5; s++) {
    const sz = -3.4 + s * 1.7;
    const sMat = flatMat(stoolColors[s % stoolColors.length], 0.65);
    const stoolSeat = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.1, 8), sMat);
    stoolSeat.position.set(4.15, 0.78, sz);
    const stoolLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 0.76, 6), bambooMat);
    stoolLeg.position.set(4.15, 0.38, sz);
    barGroup.add(stoolSeat, stoolLeg);
  }

  // Side Patio Tables, Umbrellas & Stools on the North & South deck wings (completely clear of West entrance!)
  const patioUmbrellaColors = [0xff6b8b, 0x22d3ee, 0xfacc15, 0x34d399];
  const patioSpots: Array<[number, number, number]> = [
    [-0.8, -6.5, 0],
    [2.6, -6.5, 1],
    [-0.8, 6.5, 2],
    [2.6, 6.5, 3],
  ];
  for (const [tx, tz, colIdx] of patioSpots) {
    const tTop = new THREE.Mesh(new THREE.CylinderGeometry(0.76, 0.76, 0.1, 10), darkWoodMat);
    tTop.position.set(tx, 0.88, tz);
    const tLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.86, 6), bambooMat);
    tLeg.position.set(tx, 0.43, tz);
    barGroup.add(tTop, tLeg);

    for (const sx of [-0.95, 0.95]) {
      const pSeat = new THREE.Mesh(
        new THREE.CylinderGeometry(0.26, 0.26, 0.1, 8),
        flatMat(patioUmbrellaColors[(colIdx + (sx > 0 ? 1 : 0)) % patioUmbrellaColors.length], 0.65)
      );
      pSeat.position.set(tx + sx, 0.56, tz);
      const pLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.54, 6), bambooMat);
      pLeg.position.set(tx + sx, 0.27, tz);
      barGroup.add(pSeat, pLeg);
    }

    if (tx > 0) {
      const uPole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.35, 6), bambooMat);
      uPole.position.set(tx, 1.25, tz);
      const uCanopy = new THREE.Mesh(
        new THREE.ConeGeometry(1.45, 0.52, 8),
        flatMat(patioUmbrellaColors[colIdx], 0.72)
      );
      uCanopy.position.set(tx, 2.48, tz);
      barGroup.add(uPole, uCanopy);
    }
  }

  coastCasters.add(barGroup);
  addStaticBox(world, 92.4, 2.2, 32, 2.85, 2.2, 5.05);

  // --- 3 Destructible & Doc-Ock Grabbable Lifeguard Towers along the Golden Beach (x = 99, z = -46, +12, +56) ---
  for (const tz of [-46, 12, 56]) {
    destructibleSpawns.push({
      kind: 'tower',
      towerStyle: 'lifeguard',
      x: 99,
      z: tz,
      yaw: 0,
    });
  }

  // --- Lifeguard Safe Beach Zone: center = (103, 0, 12), radius = 9.0, pulsing orange-and-white ring ---
  const lifeguardZone: TipZoneInfo = {
    center: new THREE.Vector3(103, 0, 12),
    radius: 9.0,
  };

  const lgOuterRingMat = new THREE.MeshBasicMaterial({
    color: 0xff6b00,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
  });
  const lgOuterRing = new THREE.Mesh(new THREE.RingGeometry(4.1, 5.05, 36), lgOuterRingMat);
  lgOuterRing.rotation.x = -Math.PI / 2;
  lgOuterRing.position.set(lifeguardZone.center.x, 0.068, lifeguardZone.center.z);
  lgOuterRing.userData.noMerge = true;

  const lgInnerRingMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });
  const lgInnerRing = new THREE.Mesh(new THREE.RingGeometry(3.35, 4.02, 36), lgInnerRingMat);
  lgInnerRing.rotation.x = -Math.PI / 2;
  lgInnerRing.position.set(lifeguardZone.center.x, 0.066, lifeguardZone.center.z);
  lgInnerRing.userData.noMerge = true;

  lgOuterRing.onBeforeRender = () => {
    const t = performance.now() * 0.0046;
    const pulse = 0.94 + Math.sin(t) * 0.07;
    lgOuterRing.scale.set(pulse, pulse, 1);
    lgInnerRing.scale.set(pulse, pulse, 1);
    const wave = Math.sin(t) * 0.5 + 0.5;
    lgOuterRingMat.opacity = 0.5 + wave * 0.45;
    lgInnerRingMat.opacity = 0.5 + (1 - wave) * 0.45;
  };
  coastGround.add(lgOuterRing, lgInnerRing);

  const lgInnerPad = new THREE.Mesh(
    new THREE.CircleGeometry(3.3, 36),
    new THREE.MeshBasicMaterial({
      color: 0xff7b00,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
    })
  );
  lgInnerPad.rotation.x = -Math.PI / 2;
  lgInnerPad.position.set(lifeguardZone.center.x, 0.056, lifeguardZone.center.z);
  coastGround.add(lgInnerPad);

  // Aussie Red-and-Yellow Lifeguard Patrol Flags framing the Safe Beach Zone!
  const flagRedMat = flatMat(0xef4444, 0.72);
  const flagYellowMat = flatMat(0xfacc15, 0.72);
  for (const fz of [6.5, 17.5]) {
    const fPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3.0, 6), poleWhiteMat);
    fPole.position.set(107.2, 1.5, fz);
    fPole.castShadow = false;
    const fTop = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.45, 0.95), flagRedMat);
    fTop.position.set(107.2, 2.7, fz + 0.45);
    const fBot = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.45, 0.95), flagYellowMat);
    fBot.position.set(107.2, 2.25, fz + 0.45);
    coastGround.add(fPole, fTop, fBot);
  }

  // --- 5 Soft Sand Traps along the Golden Beach (clear of Lifeguard Safe Zone & Towers!) ---
  const sandTraps: SandTrapZone[] = [
    { x: 105.5, z: -78, radiusX: 4.5, radiusZ: 7.0 },
    { x: 106.0, z: -26, radiusX: 4.4, radiusZ: 6.8 },
    { x: 105.5, z: -6, radiusX: 4.2, radiusZ: 6.0 },
    { x: 106.0, z: 34, radiusX: 4.4, radiusZ: 6.8 },
    { x: 105.5, z: 74, radiusX: 4.6, radiusZ: 7.2 },
  ];

  const deepSandMat = flatMat(0xe2b766, 0.96);
  const rippleCrestMat = flatMat(0xf1cd84, 0.94);
  const rippleTroughMat = flatMat(0xcfa04c, 0.96);

  for (let i = 0; i < sandTraps.length; i++) {
    const st = sandTraps[i];
    const patch = new THREE.Group();
    patch.position.set(st.x, 0.012, st.z);

    // Sculpted elliptical soft-sand patch base
    const baseDisc = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.06, 0.04, 18), deepSandMat);
    baseDisc.scale.set(st.radiusX, 1, st.radiusZ);
    baseDisc.receiveShadow = true;
    patch.add(baseDisc);

    // 6 distinct rippled golden sand ridges across the trap so players spot soft sand easily!
    for (let r = -2.5; r <= 2.5; r += 1.0) {
      const rz = (r / 3.0) * st.radiusZ * 0.86;
      const frac = Math.sqrt(Math.max(0.15, 1 - (rz / st.radiusZ) * (rz / st.radiusZ)));
      const ridgeLen = st.radiusX * 1.65 * frac;
      const ridge = new THREE.Mesh(
        new THREE.BoxGeometry(ridgeLen, 0.09, 0.42),
        Math.round(r + 2.5) % 2 === 0 ? rippleCrestMat : rippleTroughMat
      );
      ridge.position.set(Math.sin(r * 1.4 + i) * 0.35, 0.045, rz);
      ridge.rotation.y = 0.08 * (i % 2 === 0 ? 1 : -1);
      ridge.receiveShadow = true;
      patch.add(ridge);
    }

    coastGround.add(patch);
  }

  // Lush Palm Trees lining the boardwalk & beach verge (destructible & solid — clear of Cafe, Bar & Lifeguard Towers!)
  const palmSpots: [number, number, number, number][] = [
    [85.4, -142, 1.05, 0.5],
    [85.4, -118, 0.95, 2.2],
    [85.4, -92, 1.1, 4.0],
    [85.4, -64, 1.0, 1.1],
    [85.4, -44, 1.12, 3.1],
    [85.4, -12, 0.96, 5.2],
    [85.4, 12, 1.08, 0.8],
    [85.4, 48, 0.98, 2.7],
    [85.4, 68, 1.06, 4.6],
    [95.8, -130, 1.14, 1.8],
    [95.8, -94, 1.04, 4.9],
    [95.8, -62, 1.06, 0.4],
    [95.8, -14, 1.02, 2.5],
    [95.8, 78, 0.98, 5.5],
    [88.0, 96, 1.08, 2.1],
    [98.0, 102, 1.12, 4.2],
  ];
  for (const [px, pz, _sc, rot] of palmSpots) {
    destructibleSpawns.push({
      kind: 'tree',
      x: px,
      z: pz,
      yaw: rot,
      treeVariant: 'palm',
    });
  }

  // Colorful Beach Umbrellas & Sunbathing Towels dotted along the golden sand (clear of Safe Zone, Towers & Sand Traps!)
  const umbrellaPalettes: [number, number][] = [
    [0xff595e, 0xffffff],
    [0x00bbf9, 0xfff3b0],
    [0x2ec4b6, 0xffffff],
    [0xffca3a, 0xff595e],
    [0x9b5de5, 0xfff8e7],
    [0xf15bb5, 0xffffff],
  ];
  const umbrellaSpots: [number, number, number][] = [
    [101.5, -134, 0.3],
    [106.5, -114, -0.4],
    [100.5, -96, 0.6],
    [105.5, -60, -0.2],
    [106.5, -42, 0.4],
    [105.5, 48, 0.5],
    [101.5, 90, 0.15],
  ];
  for (let i = 0; i < umbrellaSpots.length; i++) {
    const [ux, uz, yaw] = umbrellaSpots[i];
    const [colA, colB] = umbrellaPalettes[i % umbrellaPalettes.length];

    const uGroup = new THREE.Group();
    uGroup.position.set(ux, 0, uz);
    uGroup.rotation.y = yaw;

    const towel = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.04, 2.3),
      flatMat(colA, 0.92)
    );
    towel.position.set(ux + Math.cos(yaw) * 1.15, 0.02, uz - Math.sin(yaw) * 1.15);
    towel.rotation.y = yaw;
    towel.receiveShadow = true;
    coastGround.add(towel);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.55, 6), poleWhiteMat);
    pole.position.y = 1.25;
    pole.rotation.z = 0.1;
    pole.castShadow = true;
    uGroup.add(pole);

    const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.75, 0.65, 8), flatMat(colA, 0.72));
    canopy.position.set(-0.12, 2.52, 0);
    canopy.rotation.z = 0.1;
    canopy.castShadow = true;
    uGroup.add(canopy);

    const canopyAccent = new THREE.Mesh(
      new THREE.ConeGeometry(1.12, 0.44, 8),
      flatMat(colB, 0.72)
    );
    canopyAccent.position.set(-0.14, 2.66, 0);
    canopyAccent.rotation.z = 0.1;
    uGroup.add(canopyAccent);

    coastCasters.add(uGroup);
  }

  // Three scenic sailboats bobbing out on the turquoise bay beyond the deep-sea play wall!
  const sailWhite = flatMat(0xf8fafc, 0.78);
  const sailBoats: [number, number, number, number][] = [
    [206, -68, 0.4, 0xff595e],
    [214, 34, -0.7, 0xfacc15],
    [208, -135, 1.1, 0x38bdf8],
  ];
  for (const [bx, bz, rot, sailCol] of sailBoats) {
    const boat = new THREE.Group();
    boat.position.set(bx, 0.18, bz);
    boat.rotation.y = rot;
    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.85, 5.4), sailWhite);
    hull.position.y = 0.2;
    const hullStripe = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.24, 5.45), flatMat(sailCol, 0.6));
    hullStripe.position.y = 0.45;
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 5.6, 6), railWoodMat);
    mast.position.y = 3.2;
    const sail = new THREE.Mesh(new THREE.ConeGeometry(1.9, 4.4, 3), flatMat(sailCol, 0.7));
    sail.position.set(0, 3.6, 0.6);
    sail.scale.set(0.22, 1.0, 1.0);
    boat.add(hull, hullStripe, mast, sail);
    coastGround.add(boat);
  }

  // Outer invisible deep-sea boundary wall at x = 198 (COLLISION_GROUPS.STATIC) so nobody drives off the world!
  addStaticBox(world, 198, 2.0, 0, 1.5, 14.0, 260);

  staticGroundGroup.add(coastGround);
  staticCastersGroup.add(coastCasters);

  return { lifeguardZone, cafeZone, barZone, ocean, sandTraps };
}

/**
 * Adds inland coastal resort streetscape details throughout Bayside Heights:
 * - Warm coastal sandy-dune margins softening outer edges
 * - 4 open-air Coastal Shade Pergolas on Central Ave inner residential block corners
 * - Raised Sandstone Boulevard Palm Planters + palm-lined boulevards across the entire town
 * - Coastal Directional Resort Signs ("← LAGOON", "BEACH ESPLANADE →", "HOTEL & CAFE ↑")
 * All non-textured geometry batches via mergeStaticChildren to keep draw calls minimal!
 */
function createBaysideInlandStreetscape(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  destructibleSpawns: DestructibleSpawn[]
): void {
  const streetGround = new THREE.Group();
  const streetCasters = new THREE.Group();

  const sandstoneMat = flatMat(0xe9d8b4, 0.92);
  const sandstoneTrimMat = flatMat(0xdcc59b, 0.92);
  const sandDuneMat = flatMat(0xf0dfb0, 0.95);
  const whitePostMat = flatMat(0xfaf8f2, 0.65);
  const turqMat = flatMat(0x22d3ee, 0.62);
  const coralMat = flatMat(0xff8570, 0.68);
  const darkTrimMat = flatMat(0x0c4a6e, 0.72);

  // 1. Soft sunlit sandy-dune verge ribbons along Bayside's outer coastal margins
  // (West outer dunes behind West Ave homes, North outer dunes behind Civic Blvd, South dunes)
  const westDune = new THREE.Mesh(new THREE.PlaneGeometry(34, 290), sandDuneMat);
  westDune.rotation.x = -Math.PI / 2;
  westDune.position.set(-116, -0.008, -18);
  westDune.receiveShadow = true;
  streetGround.add(westDune);

  const northDune = new THREE.Mesh(new THREE.PlaneGeometry(224, 14), sandDuneMat);
  northDune.rotation.x = -Math.PI / 2;
  northDune.position.set(-10, -0.008, -162);
  northDune.receiveShadow = true;
  streetGround.add(northDune);

  const southDune = new THREE.Mesh(new THREE.PlaneGeometry(210, 14), sandDuneMat);
  southDune.rotation.x = -Math.PI / 2;
  southDune.position.set(-8, -0.008, 121);
  southDune.receiveShadow = true;
  streetGround.add(southDune);

  // 2. Four Destructible & Doc-Ock Grabbable Coastal Shade Pergolas on wide-open Central Ave inner corners!
  const pergolaSpots: [number, number, number, number][] = [
    [11.5, -11.5, 0x22d3ee, 0],
    [11.5, 11.5, 0xff8570, Math.PI / 2],
    [11.5, -64.5, 0xff8570, 0],
    [11.5, 64.5, 0x22d3ee, Math.PI / 2],
  ];
  for (const [px, pz, canopyColor, yaw] of pergolaSpots) {
    // Sandstone corner patio pad (non-shadow-casting ground layer)
    const patioBorder = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.08, 5.0), sandstoneTrimMat);
    patioBorder.position.set(px, 0.04, pz);
    patioBorder.receiveShadow = true;
    streetGround.add(patioBorder);

    const patioDeck = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.1, 4.4), sandstoneMat);
    patioDeck.position.set(px, 0.055, pz);
    patioDeck.receiveShadow = true;
    streetGround.add(patioDeck);

    // Spawn destructible & Doc-Ock grabbable Coastal Shade Pergola via DestructiblesManager
    destructibleSpawns.push({
      kind: 'tower',
      towerStyle: 'pergola',
      x: px,
      z: pz,
      yaw,
      color: canopyColor,
    });
  }

  // 3. Raised Sandstone Boulevard Palm Planters + Palm-Lined Boulevards across all of Bayside!
  const planterPalmSpots: [number, number][] = [
    // East Ave inner corners (clear of houses, driveways, fences & lamps!)
    [64.5, -9.6],
    [64.5, 9.6],
    [64.5, -66.6],
    [64.5, 66.5],
    // Central Ave east boulevard planters
    [9.0, -54.0],
    [9.0, -24.0],
    [9.0, 24.0],
    [9.0, 54.0],
    // Central Ave west boulevard planters
    [-9.0, -54.0],
    [-9.0, -24.0],
    [-9.0, 52.0],
  ];
  for (let i = 0; i < planterPalmSpots.length; i++) {
    const [plx, plz] = planterPalmSpots[i];
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.34, 2.45), sandstoneTrimMat);
    base.position.set(plx, 0.17, plz);
    base.receiveShadow = true;
    streetGround.add(base);

    const coping = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 2.6), whitePostMat);
    coping.position.set(plx, 0.36, plz);
    streetGround.add(coping);

    const mulch = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.06, 2.0), sandDuneMat);
    mulch.position.set(plx, 0.39, plz);
    streetGround.add(mulch);

    destructibleSpawns.push({
      kind: 'tree',
      x: plx,
      z: plz,
      yaw: (i * 1.15) % (Math.PI * 2),
      treeVariant: 'palm',
    });
  }

  // Additional boulevard palm trees lining Mid St, North St, South St, West Ave & Civic Blvd
  const boulevardPalmSpots: [number, number][] = [
    // Mid St verges
    [29.0, -9.0],
    [49.0, -9.0],
    [29.0, 9.0],
    [49.0, 9.0],
    [-30.0, -8.8],
    [-46.0, -8.8],
    [-44.0, 9.0],
    [-30.0, 9.0],
    // North St south verge
    [29.0, -67.5],
    [49.0, -67.5],
    // South St north & south verges (clear of Police Station, South house, Tip Depot & Council Depot!)
    [29.0, 67.5],
    [49.0, 67.5],
    [-36.5, 67.5],
    [-64.0, 85.0],
    [8.0, 85.0],
    [74.0, 86.0],
    // West Ave inner verge
    [-67.2, -44.0],
    [-67.2, 46.0],
    // Civic Blvd north coastal boulevard
    [-64.0, -156.8],
    [-32.0, -156.8],
    [0.0, -156.8],
    [32.0, -156.8],
    [64.0, -156.8],
  ];
  for (let i = 0; i < boulevardPalmSpots.length; i++) {
    const [bx, bz] = boulevardPalmSpots[i];
    destructibleSpawns.push({
      kind: 'tree',
      x: bx,
      z: bz,
      yaw: (i * 1.47 + 0.5) % (Math.PI * 2),
      treeVariant: 'palm',
    });
  }

  // 4. Coastal Directional Resort Signs ("← LAGOON", "BEACH ESPLANADE →", "HOTEL & CAFE ↑")
  const lagoonTex = createCoastalDirectionalSignTexture('← LAGOON', '#22d3ee');
  const beachTex = createCoastalDirectionalSignTexture('BEACH ESPLANADE →', '#ff8570');
  const hotelTex = createCoastalDirectionalSignTexture('HOTEL & CAFE ↑', '#facc15');

  const signSpecs: [number, number, number, THREE.CanvasTexture, THREE.MeshStandardMaterial][] = [
    // Central Ave & Mid St NW corner pointing West into the Palm Lagoon!
    [-8.6, -8.6, 0, lagoonTex, turqMat],
    // Central Ave & Mid St NE corner pointing East down Mid St to the Beach Esplanade!
    [8.4, -8.4, 0, beachTex, coralMat],
    // Central Ave & South St NE corner pointing East to the Beach Esplanade!
    [8.4, 67.6, 0, beachTex, coralMat],
    // East Ave & Mid St SW corner pointing North up East Ave toward Hotel & Cafe!
    [67.4, 8.6, 0, hotelTex, turqMat],
    // Central Ave & North St SE corner pointing North toward Hotel & Gym!
    [8.4, -67.6, 0, hotelTex, turqMat],
  ];

  for (const [sx, sz, yaw, tex, accentMat] of signSpecs) {
    const signGroup = new THREE.Group();
    signGroup.position.set(sx, 0, sz);
    signGroup.rotation.y = yaw;

    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.34, 0.24, 8),
      sandstoneTrimMat
    );
    plinth.position.y = 0.12;
    signGroup.add(plinth);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 3.05, 7), whitePostMat);
    post.position.y = 1.62;
    post.castShadow = false;
    signGroup.add(post);

    const finial = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), accentMat);
    finial.position.y = 3.24;
    signGroup.add(finial);

    const signFace = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.42,
      flatShading: true,
    });
    const blade = new THREE.Mesh(new THREE.BoxGeometry(2.75, 0.68, 0.12), [
      darkTrimMat,
      darkTrimMat,
      darkTrimMat,
      darkTrimMat,
      signFace,
      signFace,
    ]);
    blade.position.set(0, 2.58, 0);
    blade.castShadow = false;
    signGroup.add(blade);

    streetGround.add(signGroup);
  }

  staticGroundGroup.add(streetGround);
  staticCastersGroup.add(streetCasters);
}

/**
 * Builds the Alpine Village Hot Choc & Fondue Chalet in the NW Civic Block (x in [-70..-6], z in [-142..-82]),
 * complete with a glowing amber shuttle drop-off bay (`chaletShuttleZone` at (-36, 0, -84), radius = 9.0),
 * cozy timber A-frame chalet, steaming 3D hot chocolate mug sign, snow-dusted pines & outdoor firepit!
 */
function createAlpineHotChocChaletBlock(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[]
): TipZoneInfo {
  const center = new THREE.Vector3(-36, 0, -84);
  const radius = 9.0;

  const ground = new THREE.Group();
  const casters = new THREE.Group();

  const snowMat = flatMat(0xf8fafc, 0.78);
  const snowGroundMat = flatMat(0xeef6ff, 0.88);
  const plazaSlateMat = flatMat(0xdbe6f0, 0.9);
  const timberMat = flatMat(0x6b4423, 0.88, 0.02, {
    map: getHouseWallTexture('timber_log', 4, 2) ?? undefined,
  });
  const darkTimberMat = flatMat(0x452b1a, 0.9);
  const stoneMat = flatMat(0x64748b, 0.92);
  const roofCrimsonMat = flatMat(0x9b2226, 0.86, 0.02, {
    map: getRoofTexture('shingle', 3, 2) ?? undefined,
  });
  const warmWinMat = new THREE.MeshStandardMaterial({
    color: 0xffe19c,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.9,
    roughness: 0.25,
    flatShading: true,
  });

  // Snowy NW Civic block base + paved pull-in apron at (-36, 0, -84) joining North St (z = -76)
  const blockBase = new THREE.Mesh(new THREE.BoxGeometry(61.2, 0.04, 57.2), snowGroundMat);
  blockBase.position.set(-38, 0.015, -112);
  blockBase.receiveShadow = true;
  ground.add(blockBase);

  const bayApron = new THREE.Mesh(new THREE.BoxGeometry(24.0, 0.055, 16.0), plazaSlateMat);
  bayApron.position.set(-36, 0.024, -85.5);
  bayApron.receiveShadow = true;
  ground.add(bayApron);

  // Pulsing warm amber shuttle bay ring centered at (-36, 0, -84)
  const outerRingMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });
  const outerRing = new THREE.Mesh(new THREE.RingGeometry(4.9, 5.8, 36), outerRingMat);
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.set(center.x, 0.078, center.z);
  outerRing.userData.noMerge = true;

  const innerRingMat = new THREE.MeshBasicMaterial({
    color: 0xfef08a,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
  });
  const innerRing = new THREE.Mesh(new THREE.RingGeometry(4.1, 4.82, 36), innerRingMat);
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.set(center.x, 0.074, center.z);
  innerRing.userData.noMerge = true;

  outerRing.onBeforeRender = () => {
    const t = performance.now() * 0.0042;
    const pulse = 0.94 + Math.sin(t) * 0.065;
    outerRing.scale.set(pulse, pulse, 1);
    innerRing.scale.set(pulse, pulse, 1);
    const wave = Math.sin(t) * 0.5 + 0.5;
    outerRingMat.opacity = 0.48 + wave * 0.44;
    innerRingMat.opacity = 0.48 + (1 - wave) * 0.44;
  };
  ground.add(outerRing, innerRing);

  const bayFill = new THREE.Mesh(
    new THREE.CircleGeometry(4.05, 32),
    new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
    })
  );
  bayFill.rotation.x = -Math.PI / 2;
  bayFill.position.set(center.x, 0.064, center.z);
  ground.add(bayFill);

  // Grand Timber Village Hot Choc & Fondue Chalet centered at (-36, 0, -104), facing South (+Z)
  const chalet = new THREE.Group();
  chalet.position.set(-36, 0, -104);
  const w = 18.0;
  const d = 12.0;
  const h = 6.2;

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.9, d + 0.6), stoneMat);
  plinth.position.y = 0.45;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  chalet.add(plinth);

  const walls = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), timberMat);
  walls.position.y = h / 2 + 0.4;
  walls.castShadow = true;
  walls.receiveShadow = true;
  chalet.add(walls);

  // Horizontal log beams & glowing amber dining windows on South facade (+Z)
  for (const ly of [1.8, 3.4, 5.0]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(w + 0.36, 0.24, d + 0.36), darkTimberMat);
    beam.position.y = ly;
    chalet.add(beam);
  }
  for (const wx of [-5.8, -2.6, 2.6, 5.8]) {
    const winFrame = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.9, 0.24), darkTimberMat);
    winFrame.position.set(wx, 3.0, d / 2 + 0.05);
    const winPane = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.55, 0.28), warmWinMat);
    winPane.position.set(wx, 3.0, d / 2 + 0.08);
    chalet.add(winFrame, winPane);
  }

  // Front double timber door + welcoming veranda deck
  const door = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.8, 0.28), roofCrimsonMat);
  door.position.set(0, 2.0, d / 2 + 0.08);
  chalet.add(door);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(w + 1.4, 0.45, 3.4), darkTimberMat);
  deck.position.set(0, 0.22, d / 2 + 1.7);
  deck.receiveShadow = true;
  chalet.add(deck);

  // Steep snow-capped chalet A-frame gable roof
  const roofH = 4.6;
  const halfSpanX = w / 2 + 1.4;
  const slopeL = Math.hypot(halfSpanX, roofH);
  const slopeA = Math.atan2(roofH, halfSpanX);
  for (const side of [-1, 1]) {
    const rGrp = new THREE.Group();
    rGrp.position.set(side * (halfSpanX / 2), h + 0.4 + roofH / 2, 0);
    rGrp.rotation.z = -side * slopeA;
    rGrp.add(new THREE.Mesh(new THREE.BoxGeometry(slopeL + 0.4, 0.32, d + 2.8), roofCrimsonMat));
    const snowRoof = new THREE.Mesh(new THREE.BoxGeometry(slopeL + 0.48, 0.38, d + 2.9), snowMat);
    snowRoof.position.y = 0.28;
    rGrp.add(snowRoof);
    chalet.add(rGrp);
  }
  const gableShape = new THREE.Shape();
  gableShape.moveTo(-w / 2, 0);
  gableShape.lineTo(w / 2, 0);
  gableShape.lineTo(0, roofH - 0.2);
  gableShape.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(gableShape, { depth: d, bevelEnabled: false });
  gableGeo.translate(0, h + 0.4, -d / 2);
  chalet.add(new THREE.Mesh(gableGeo, darkTimberMat));

  // Giant 3D Steaming Hot Chocolate Mug Sculpture atop the front gable!
  const mugGroup = new THREE.Group();
  mugGroup.position.set(0, h + 2.1, d / 2 + 0.85);
  const mugBody = new THREE.Mesh(
    new THREE.CylinderGeometry(1.15, 0.98, 1.85, 10),
    flatMat(0xdc2626, 0.55)
  );
  mugBody.castShadow = true;
  const mugHandle = new THREE.Mesh(
    new THREE.TorusGeometry(0.55, 0.14, 6, 10),
    flatMat(0xf8fafc, 0.5)
  );
  mugHandle.position.set(1.1, 0, 0);
  const cocoaTop = new THREE.Mesh(
    new THREE.CylinderGeometry(1.02, 1.02, 0.14, 10),
    flatMat(0x5c3317, 0.6)
  );
  cocoaTop.position.y = 0.88;
  const creamCap = new THREE.Mesh(new THREE.DodecahedronGeometry(0.65, 0), snowMat);
  creamCap.position.y = 1.25;
  creamCap.scale.set(1.3, 0.72, 1.3);
  const steam1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), snowMat);
  steam1.position.set(-0.22, 1.95, 0);
  const steam2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.38, 0), snowMat);
  steam2.position.set(0.24, 2.48, 0);
  mugGroup.add(mugBody, mugHandle, cocoaTop, creamCap, steam1, steam2);
  chalet.add(mugGroup);

  // Crisp "VILLAGE HOT CHOC & FONDUE" overhead chalet sign facing South (+Z)
  const signTex = createAlpineSignTexture(
    'VILLAGE HOT CHOC & FONDUE',
    'VIP SHUTTLE DROP-OFF BAY',
    '#451a03',
    '#f59e0b',
    '#fef3c7'
  );
  const signFace = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45, flatShading: true });
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(13.6, 2.15, 0.36), [
    darkTimberMat,
    darkTimberMat,
    darkTimberMat,
    darkTimberMat,
    signFace,
    signFace,
  ]);
  signBoard.position.set(0, 5.55, d / 2 + 0.5);
  signBoard.castShadow = false;
  chalet.add(signBoard);

  casters.add(chalet);
  addStaticBox(world, -36, 3.8, -104, w / 2 + 0.2, 3.8, d / 2 + 0.2);

  // Outdoor stone firepit & snow-dusted Alpine pines flanking the chalet
  const pitBase = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.55, 0.55, 8), stoneMat);
  pitBase.position.set(-51, 0.28, -94);
  const pitFire = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.65, 0),
    new THREE.MeshStandardMaterial({
      color: 0xff922b,
      emissive: 0xf97316,
      emissiveIntensity: 1.5,
      roughness: 0.4,
      flatShading: true,
    })
  );
  pitFire.position.set(-51, 0.72, -94);
  casters.add(pitBase, pitFire);

  const chaletPines: [number, number][] = [
    [-62, -90],
    [-62, -112],
    [-60, -132],
    [-42, -133],
    [-22, -132],
    [-14, -114],
    [-14, -92],
  ];
  for (let i = 0; i < chaletPines.length; i++) {
    destructibleSpawns.push({
      kind: 'tree',
      x: chaletPines[i][0],
      z: chaletPines[i][1],
      yaw: i * 1.1,
      treeVariant: 'pine',
    });
  }

  staticGroundGroup.add(ground);
  staticCastersGroup.add(casters);
  return { center, radius };
}

/**
 * Builds the Mt. Snowy Winter Village Square in the NE Civic Block (x in [6..70], z in [-142..-82])
 * with an Alpine timber clock chalet, giant festive snowman sculpture, glowing firepit & snowy pines!
 */
function createAlpineVillageSquareBlock(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[]
): void {
  const ground = new THREE.Group();
  const casters = new THREE.Group();

  const snowGroundMat = flatMat(0xeef6ff, 0.88);
  const plazaSlateMat = flatMat(0xdbe6f0, 0.9);
  const snowMat = flatMat(0xf8fafc, 0.78);
  const timberMat = flatMat(0x5c3d2e, 0.88, 0.02, {
    map: getHouseWallTexture('timber_log', 4, 2) ?? undefined,
  });
  const darkTimberMat = flatMat(0x3e2723, 0.9);
  const roofForestMat = flatMat(0x1b4332, 0.86, 0.02, {
    map: getRoofTexture('shingle', 4, 2) ?? undefined,
  });
  const stoneMat = flatMat(0x64748b, 0.92);
  const warmWinMat = new THREE.MeshStandardMaterial({
    color: 0xffe19c,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.85,
    roughness: 0.28,
    flatShading: true,
  });

  const base = new THREE.Mesh(new THREE.BoxGeometry(61.2, 0.04, 57.2), snowGroundMat);
  base.position.set(38, 0.015, -112);
  base.receiveShadow = true;
  ground.add(base);

  const squarePad = new THREE.Mesh(new THREE.CylinderGeometry(16.5, 17.0, 0.05, 16), plazaSlateMat);
  squarePad.position.set(38, 0.025, -104);
  squarePad.receiveShadow = true;
  ground.add(squarePad);

  // Alpine Village Clock Tower Chalet along north side at (38, 0, -128)
  const hall = new THREE.Group();
  hall.position.set(38, 0, -128);
  const body = new THREE.Mesh(new THREE.BoxGeometry(20.0, 6.2, 10.5), timberMat);
  body.position.y = 3.1;
  body.castShadow = true;
  body.receiveShadow = true;
  hall.add(body);

  const roof = new THREE.Mesh(new THREE.ConeGeometry(12.8, 3.8, 4), roofForestMat);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(1.22, 1, 0.72);
  roof.position.y = 8.0;
  roof.castShadow = true;
  hall.add(roof);

  const roofSnow = new THREE.Mesh(new THREE.ConeGeometry(12.2, 3.1, 4), snowMat);
  roofSnow.rotation.y = Math.PI / 4;
  roofSnow.scale.set(1.18, 1, 0.68);
  roofSnow.position.y = 8.45;
  hall.add(roofSnow);

  // Central Alpine Clock Tower spire
  const spire = new THREE.Mesh(new THREE.BoxGeometry(3.8, 11.2, 3.8), darkTimberMat);
  spire.position.set(0, 5.6, 1.2);
  spire.castShadow = true;
  const spireCap = new THREE.Mesh(new THREE.ConeGeometry(2.9, 3.4, 4), snowMat);
  spireCap.rotation.y = Math.PI / 4;
  spireCap.position.set(0, 12.8, 1.2);
  const clockFace = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.16, 14), snowMat);
  clockFace.rotation.x = Math.PI / 2;
  clockFace.position.set(0, 9.2, 3.15);
  hall.add(spire, spireCap, clockFace);

  for (const wx of [-6.5, -3.2, 3.2, 6.5]) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(1.9, 1.6, 0.24), warmWinMat);
    win.position.set(wx, 3.1, 5.26);
    hall.add(win);
  }

  const signTex = createAlpineSignTexture(
    'MT. SNOWY ALPINE VILLAGE',
    'SKI RENTALS • APRES-SKI • LIFT PASSES',
    '#1b4332',
    '#f8fafc',
    '#ffffff'
  );
  const signFace = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45, flatShading: true });
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(14.5, 2.0, 0.35), [
    darkTimberMat,
    darkTimberMat,
    darkTimberMat,
    darkTimberMat,
    signFace,
    signFace,
  ]);
  signBoard.position.set(0, 5.4, 5.42);
  hall.add(signBoard);

  casters.add(hall);
  addStaticBox(world, 38, 3.8, -128, 10.2, 3.8, 5.4);

  // Giant Festive Snowman Monument right in the center of the Winter Square (38, 0, -104)!
  const monument = new THREE.Group();
  monument.position.set(38, 0, -104);
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.5, 0.65, 10), stoneMat);
  pedestal.position.y = 0.32;
  const ball1 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.85, 1), snowMat);
  ball1.position.y = 2.05;
  ball1.castShadow = true;
  const ball2 = new THREE.Mesh(new THREE.IcosahedronGeometry(1.32, 1), snowMat);
  ball2.position.y = 4.25;
  ball2.castShadow = true;
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.88, 1), snowMat);
  head.position.y = 5.88;
  head.castShadow = true;
  const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.22, 6, 12), flatMat(0xdc2626, 0.7));
  scarf.rotation.x = Math.PI / 2;
  scarf.position.y = 5.18;
  const carrot = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.85, 6), flatMat(0xf97316, 0.7));
  carrot.rotation.x = Math.PI / 2;
  carrot.position.set(0, 5.85, 1.05);
  const hatBrim = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.14, 10), flatMat(0x1e293b, 0.7));
  hatBrim.position.y = 6.68;
  const hatTop = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.78, 1.15, 10), flatMat(0x1e293b, 0.7));
  hatTop.position.y = 7.28;
  monument.add(pedestal, ball1, ball2, head, scarf, carrot, hatBrim, hatTop);
  casters.add(monument);
  addStaticBox(world, 38, 2.5, -104, 2.4, 2.5, 2.4);

  // Evergreen snow-dusted pines framing the Winter Village Square
  const sqPines: [number, number][] = [
    [14, -92],
    [14, -112],
    [14, -132],
    [62, -92],
    [62, -112],
    [62, -132],
    [26, -88],
    [50, -88],
  ];
  for (let i = 0; i < sqPines.length; i++) {
    destructibleSpawns.push({
      kind: 'tree',
      x: sqPines[i][0],
      z: sqPines[i][1],
      yaw: i * 0.85,
      treeVariant: 'pine',
    });
  }

  staticGroundGroup.add(ground);
  staticCastersGroup.add(casters);
}

/**
 * Builds the entire East Alpine Ski Mountain Slope (x = 96..228, rising steeply to +42m Summit Plateau),
 * groomed pistes, slalom race gates, 4 snowy ski jump kickers, 6 slalom boulder/log chicanes,
 * 3 snow-making cannons, orange safety net fences, rocky alpine cliff flanks, Ski Lift boarding pad,
 * Ski Patrol First Aid Lodge (`skiPatrolZone`), Summit Après-Ski Lodge (`summitLodgeZone`),
 * 4 destructible `'ski_hut'` towers, 8 Black Ice Patches + NW Frozen Skating Rink (`iceZones`),
 * and 8 Sculpted Roadside Snowbanks (`snowbankZones`)!
 */
function createAlpineSkiMountainAndHazards(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[],
  getTerrainHeightAt: (x: number, z: number) => number
): {
  alpine: AlpineInfo;
  skiPatrolZone: TipZoneInfo;
  summitLodgeZone: TipZoneInfo;
} {
  const mtnGround = new THREE.Group();
  const mtnCasters = new THREE.Group();

  const slopeStartX = 96;
  const summitStartX = 228;
  const summitY = 42.0;
  const liftBasePos = new THREE.Vector3(95, 0, -10);
  const liftSummitPos = new THREE.Vector3(231, 42, -10);

  const snowSlopeMat = flatMat(0xf1f5f9, 0.84);
  const pisteBlueMat = flatMat(0xdbeafe, 0.72);
  const pisteEdgeMat = flatMat(0x93c5fd, 0.65);
  const snowCapMat = flatMat(0xf8fafc, 0.78);
  const rockMatA = flatMat(0x64748b, 0.92);
  const rockMatB = flatMat(0x475569, 0.94);
  const timberMat = flatMat(0x6b4423, 0.88, 0.02, {
    map: getHouseWallTexture('timber_log', 4, 2) ?? undefined,
  });
  const darkTimberMat = flatMat(0x452b1a, 0.9);
  const redPatrolMat = flatMat(0xdc2626, 0.6);
  const blueGateMat = flatMat(0x2563eb, 0.6);
  const orangeSafetyMat = flatMat(0xff5a1f, 0.52);
  const yellowCannonMat = flatMat(0xfacc15, 0.45, 0.18);
  const blueCannonMat = flatMat(0x0284c7, 0.45, 0.2);
  const darkSteelMat = flatMat(0x1e293b, 0.5, 0.55);
  const warmWinMat = new THREE.MeshStandardMaterial({
    color: 0xffe19c,
    emissive: 0xfbbf24,
    emissiveIntensity: 1.05,
    roughness: 0.25,
    flatShading: true,
  });

  // --- 1. Visual Snowy Ski Mountain Slope (x = 96..228, y = 0..+42.0) + Summit Plateau (y = +42.0) ---
  const slopeDx = summitStartX - slopeStartX; // 132
  const slopeDy = summitY; // +42.0
  const slopeLen = Math.hypot(slopeDx, slopeDy);
  const slopeTheta = Math.atan2(slopeDy, slopeDx); // +17.65 deg around +Z!

  const slopedGroup = new THREE.Group();
  slopedGroup.position.set((slopeStartX + summitStartX) / 2, slopeDy / 2, 0);
  slopedGroup.rotation.z = slopeTheta;

  const slopeMesh = new THREE.Mesh(new THREE.PlaneGeometry(slopeLen + 0.18, 720), snowSlopeMat);
  slopeMesh.rotation.x = -Math.PI / 2;
  slopeMesh.receiveShadow = true;
  slopedGroup.add(slopeMesh);

  // 3 Groomed Blue-White Ski Piste Strips running cleanly down the longer mountain slope!
  const pisteRuns: Array<{ z: number; width: number }> = [
    { z: -76, width: 24 },
    { z: -30, width: 22 },
    { z: 26, width: 26 },
  ];
  for (const run of pisteRuns) {
    const piste = new THREE.Mesh(new THREE.PlaneGeometry(slopeLen - 0.6, run.width), pisteBlueMat);
    piste.rotation.x = -Math.PI / 2;
    piste.position.set(0, 0.035, run.z);
    piste.receiveShadow = true;
    slopedGroup.add(piste);

    for (const side of [-1, 1]) {
      const edgeStripe = new THREE.Mesh(new THREE.PlaneGeometry(slopeLen - 0.6, 0.85), pisteEdgeMat);
      edgeStripe.rotation.x = -Math.PI / 2;
      edgeStripe.position.set(0, 0.042, run.z + side * (run.width / 2 - 0.45));
      slopedGroup.add(edgeStripe);
    }
  }
  mtnGround.add(slopedGroup);

  // Snow-Covered Summit Plateau Visual Mesh (x in [227.5..343.5], y = +42.0)
  const summitMesh = new THREE.Mesh(new THREE.PlaneGeometry(116, 720), snowSlopeMat);
  summitMesh.rotation.x = -Math.PI / 2;
  summitMesh.position.set(285.5, summitY, 0);
  summitMesh.receiveShadow = true;
  mtnGround.add(summitMesh);

  // --- 2. Red / Blue Slalom Race Gates are now built & simulated dynamically by AlpineResortManager ---
  // (smashable with spinning physics & snow spray when clipped by the truck!)

  // --- 2b. 4 Sculpted Snowy Ski Jump Kickers along the Downhill Pistes (x = 122..196) ---
  // Uses pure mountain slope height (never double-counting kicker height!) and embeds a solid
  // snowpark kicker mound seamlessly into the mountain piste with zero floating edges.
  const kickerGroup = new THREE.Group();
  const kickerSpecs: Array<[number, number]> = [
    [196, -34],
    [164, 18],
    [136, -28],
    [122, 32],
  ];
  const kickerW = 9.4;
  const getPureSlopeY = (x: number): number => {
    if (x <= slopeStartX) return 0;
    if (x >= summitStartX) return summitY;
    return ((x - slopeStartX) / (summitStartX - slopeStartX)) * summitY;
  };

  for (let i = 0; i < kickerSpecs.length; i++) {
    const [kx, kz] = kickerSpecs[i];
    const xIn = kx + 7.2;
    const xMid = kx + 1.8;
    const xLip = kx - 4.0;
    const xFoot = kx - 6.2;

    const ySlopeIn = getPureSlopeY(xIn);
    const ySlopeMid = getPureSlopeY(xMid);
    const ySlopeLip = getPureSlopeY(xLip);
    const ySlopeFoot = getPureSlopeY(xFoot);

    const yIn = ySlopeIn - 0.04;
    const yMid = ySlopeMid + 0.55;
    const yLip = ySlopeLip + 1.85; // Natural 1.85m sculpted snowpark kicker lip above the downhill piste!
    const yFoot = ySlopeFoot - 0.15;

    // Sculpted solid snowpark kicker mound sunk deep into the mountain slope (zero floating gaps!)
    const wedgeShape = new THREE.Shape();
    wedgeShape.moveTo(xIn, yIn);
    wedgeShape.lineTo(xMid, yMid);
    wedgeShape.lineTo(xLip, yLip);
    wedgeShape.lineTo(xFoot, yFoot);
    wedgeShape.lineTo(xFoot, ySlopeFoot - 1.8);
    wedgeShape.lineTo(xIn, ySlopeIn - 1.8);
    wedgeShape.closePath();

    const wedgeGeo = new THREE.ExtrudeGeometry(wedgeShape, {
      depth: kickerW,
      bevelEnabled: false,
    });
    wedgeGeo.translate(0, 0, -kickerW / 2);
    const wedgeMesh = new THREE.Mesh(wedgeGeo, snowCapMat);
    wedgeMesh.position.set(0, 0, kz);
    wedgeMesh.castShadow = true;
    wedgeMesh.receiveShadow = true;
    kickerGroup.add(wedgeMesh);

    // Bright orange-and-white checkered takeoff lip strips flush along the launch deck!
    const deckDx = xMid - xLip; // 5.8
    const deckDy = yMid - yLip;
    const deckTheta = Math.atan2(deckDy, deckDx);
    const deckNormalX = -Math.sin(deckTheta);
    const deckNormalY = Math.cos(deckTheta);
    const checkerCount = 8;
    const tileW = kickerW / checkerCount;
    const stripX = xLip + 0.55;

    for (let c = 0; c < checkerCount; c++) {
      const tileZ = kz - kickerW / 2 + (c + 0.5) * tileW;
      for (let row = 0; row < 2; row++) {
        const isOrange = (c + row) % 2 === 0;
        const rx = stripX + row * 0.56;
        const ry = yLip + (rx - xLip) * (deckDy / deckDx);
        const tile = new THREE.Mesh(
          new THREE.BoxGeometry(0.54, 0.06, tileW - 0.04),
          isOrange ? orangeSafetyMat : snowCapMat
        );
        tile.position.set(rx + deckNormalX * 0.03, ry + deckNormalY * 0.03, tileZ);
        tile.rotation.z = deckTheta;
        kickerGroup.add(tile);
      }
    }

    // Orange takeoff corner marker flags on left & right lip edges for downhill visibility
    for (const side of [-1, 1] as const) {
      const postZ = kz + side * (kickerW / 2 + 0.25);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 2.3, 6), orangeSafetyMat);
      post.position.set(xLip + 0.25, yLip + 1.05, postZ);
      kickerGroup.add(post);

      const pennant = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.45, 0.08), orangeSafetyMat);
      pennant.position.set(xLip + 0.62, yLip + 1.9, postZ);
      kickerGroup.add(pennant);
    }

    // Visual-only snow kicker ramp! Physics elevation & juicy downhill launch boost are handled
    // smoothly via getTerrainHeightAt(x, z) + AlpineResortManager.updateSkiJumpKickers() so the
    // flat-bottomed Bin Truck NEVER wedges or gets stuck on a static box collider from any angle!
  }
  mergeStaticChildren(kickerGroup, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  mtnGround.add(kickerGroup);

  // --- 2c. 3 Static Slalom Boulder Chicane Obstacles across the Pistes (Fallen-Log Obstacles are now
  // dynamic knockable physics props built & simulated by AlpineResortManager!) ---
  const obstacleGroup = new THREE.Group();
  const boulderSpecs: Array<{
    x: number;
    z: number;
    yaw: number;
    isRed: boolean;
  }> = [
    { x: 214, z: -74, yaw: 0.4, isRed: true },
    { x: 148, z: -72, yaw: 1.1, isRed: true },
    { x: 182, z: 31, yaw: 0.85, isRed: true },
  ];

  for (let i = 0; i < boulderSpecs.length; i++) {
    const obs = boulderSpecs[i];
    const gy = getTerrainHeightAt(obs.x, obs.z);
    const flagMat = obs.isRed ? redPatrolMat : blueGateMat;

    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(1.75, 0),
      i % 2 === 0 ? rockMatA : rockMatB
    );
    rock.position.set(obs.x, gy + 0.85, obs.z);
    rock.scale.set(1.15, 0.82, 1.35);
    rock.rotation.set(0.2, obs.yaw, 0.15);
    obstacleGroup.add(rock);

    const snowCap = new THREE.Mesh(new THREE.DodecahedronGeometry(1.35, 0), snowCapMat);
    snowCap.position.set(obs.x + 0.12, gy + 1.55, obs.z);
    snowCap.scale.set(1.05, 0.42, 1.18);
    snowCap.rotation.y = obs.yaw;
    obstacleGroup.add(snowCap);

    addStaticBox(world, obs.x, gy + 0.9, obs.z, 1.55, 1.0, 1.8, obs.yaw);

    // Slalom warning flag flanking the boulder
    const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 2.5, 6), flagMat);
    flagPole.position.set(obs.x, gy + 1.25, obs.z + (obs.isRed ? -2.3 : 2.3));
    const flagBanner = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.55, 0.95), flagMat);
    flagBanner.position.set(obs.x, gy + 2.15, obs.z + (obs.isRed ? -1.85 : 1.85));
    obstacleGroup.add(flagPole, flagBanner);
  }
  mergeStaticChildren(obstacleGroup, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  mtnGround.add(obstacleGroup);

  // --- 2d. 3 Snow-Making Cannon Props (Orange Ski-Course Safety Net Fences are now interactive/smashable
  // in AlpineResortManager with bounce & flying debris!) ---
  const pistePropsGroup = new THREE.Group();
  const cannonSpecs: Array<{ x: number; z: number; aimYaw: number }> = [
    { x: 116, z: -44, aimYaw: 0.45 },
    { x: 160, z: 42, aimYaw: -2.45 },
    { x: 204, z: -56, aimYaw: -0.55 },
  ];
  for (const c of cannonSpecs) {
    const gy = getTerrainHeightAt(c.x, c.z);
    const cannon = new THREE.Group();
    cannon.position.set(c.x, gy, c.z);
    cannon.rotation.y = c.aimYaw;

    // 3 sturdy tripod legs + central pedestal
    for (let l = 0; l < 3; l++) {
      const a = (l / 3) * Math.PI * 2;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.55, 5), darkSteelMat);
      leg.position.set(Math.cos(a) * 0.55, 0.52, Math.sin(a) * 0.55);
      leg.rotation.z = Math.cos(a) * 0.48;
      leg.rotation.x = -Math.sin(a) * 0.48;
      cannon.add(leg);
    }
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 1.2, 6), darkSteelMat);
    pedestal.position.y = 0.72;
    cannon.add(pedestal);

    // Bright yellow turbine snow-blower barrel + blue intake cowl & control box
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.36, 1.65, 8), yellowCannonMat);
    barrel.rotation.x = Math.PI / 2 - 0.38;
    barrel.position.set(0, 1.65, 0.22);
    cannon.add(barrel);

    const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.55, 8), blueCannonMat);
    cowl.rotation.x = Math.PI / 2 - 0.38;
    cowl.position.set(0, 1.38, -0.52);
    cannon.add(cowl);

    const ctrlBox = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 0.32), blueCannonMat);
    ctrlBox.position.set(0.36, 1.05, -0.15);
    cannon.add(ctrlBox);

    pistePropsGroup.add(cannon);
    addStaticBox(world, c.x, gy + 1.0, c.z, 0.85, 1.0, 0.85);
  }
  mergeStaticChildren(pistePropsGroup, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  mtnGround.add(pistePropsGroup);

  // --- 3. Rocky Alpine Cliff Edges along North & South Mountain Flanks + Towering Summit Peaks (x > 268) ---
  const cliffSpecs: Array<[number, number, number, number]> = [
    // North mountain cliff flank (z in -165..-142)
    [110, -158, 12, 18],
    [140, -160, 15, 24],
    [172, -158, 17, 28],
    [206, -156, 18, 30],
    [238, -154, 19, 32],
    [260, -142, 18, 32],
    // South mountain cliff flank (z in +112..+132)
    [112, 122, 12, 18],
    [144, 124, 15, 24],
    [176, 122, 17, 28],
    [210, 120, 18, 30],
    [240, 118, 19, 32],
    [260, 108, 18, 30],
    // Majestic towering jagged alpine mountain peaks rising behind Summit Plateau (x > 268)
    [278, -124, 28, 48],
    [284, -64, 30, 56],
    [288, 0, 34, 62],
    [282, 62, 30, 54],
    [276, 116, 26, 46],
  ];
  for (let i = 0; i < cliffSpecs.length; i++) {
    const [cx, cz, rad, h] = cliffSpecs[i];
    const baseY = getTerrainHeightAt(Math.min(cx, 250), cz);
    const cliff = new THREE.Mesh(
      new THREE.ConeGeometry(rad, h, 6),
      i % 2 === 0 ? rockMatA : rockMatB
    );
    cliff.position.set(cx, baseY + h * 0.42, cz);
    cliff.rotation.y = i * 0.7;
    cliff.castShadow = true;
    cliff.receiveShadow = true;
    mtnCasters.add(cliff);

    const peakSnow = new THREE.Mesh(new THREE.ConeGeometry(rad * 0.58, h * 0.52, 6), snowCapMat);
    peakSnow.position.set(cx, baseY + h * 0.68, cz);
    peakSnow.rotation.y = i * 0.7;
    mtnCasters.add(peakSnow);
  }

  // --- 4. Glowing Ski Lift Boarding Pad Decal at Base (95, 0, -10) ---
  // (All ski lift terminals, lattice towers, bullwheels, overhead signs & cables are built by AlpineResortManager
  // with zero duplicate geometry or summit-blocking static colliders!)
  const liftBoardRing = new THREE.Mesh(
    new THREE.RingGeometry(2.6, 3.2, 32),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    })
  );
  liftBoardRing.rotation.x = -Math.PI / 2;
  liftBoardRing.position.set(liftBasePos.x, 0.068, liftBasePos.z - 2.6);
  liftBoardRing.userData.noMerge = true;

  const liftBoardPad = new THREE.Mesh(
    new THREE.CircleGeometry(2.55, 32),
    new THREE.MeshBasicMaterial({
      color: 0x0ea5e9,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
    })
  );
  liftBoardPad.rotation.x = -Math.PI / 2;
  liftBoardPad.position.set(liftBasePos.x, 0.062, liftBasePos.z - 2.6);
  liftBoardPad.userData.noMerge = true;
  mtnGround.add(liftBoardRing, liftBoardPad);

  // --- 5. Ski Patrol First Aid Lodge (`skiPatrolZone`: center (82, 0, -34), radius 8.5) ---
  const skiPatrolZone: TipZoneInfo = {
    center: new THREE.Vector3(82, 0, -34),
    radius: 8.5,
  };

  // Pulsing Red-and-White First Aid Bay Ring centered at (82, 0, -34)
  const patrolOuterMat = new THREE.MeshBasicMaterial({
    color: 0xef4444,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });
  const patrolOuter = new THREE.Mesh(new THREE.RingGeometry(4.4, 5.25, 36), patrolOuterMat);
  patrolOuter.rotation.x = -Math.PI / 2;
  patrolOuter.position.set(skiPatrolZone.center.x, 0.078, skiPatrolZone.center.z);
  patrolOuter.userData.noMerge = true;

  const patrolInnerMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });
  const patrolInner = new THREE.Mesh(new THREE.RingGeometry(3.65, 4.32, 36), patrolInnerMat);
  patrolInner.rotation.x = -Math.PI / 2;
  patrolInner.position.set(skiPatrolZone.center.x, 0.074, skiPatrolZone.center.z);
  patrolInner.userData.noMerge = true;

  patrolOuter.onBeforeRender = () => {
    const t = performance.now() * 0.0052;
    const pulse = 0.94 + Math.sin(t) * 0.065;
    patrolOuter.scale.set(pulse, pulse, 1);
    patrolInner.scale.set(pulse, pulse, 1);
    const wave = Math.sin(t) * 0.5 + 0.5;
    patrolOuterMat.opacity = 0.48 + wave * 0.45;
    patrolInnerMat.opacity = 0.48 + (1 - wave) * 0.45;
  };
  mtnGround.add(patrolOuter, patrolInner);

  const patrolPad = new THREE.Mesh(
    new THREE.CircleGeometry(3.6, 32),
    new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
    })
  );
  patrolPad.rotation.x = -Math.PI / 2;
  patrolPad.position.set(skiPatrolZone.center.x, 0.064, skiPatrolZone.center.z);
  mtnGround.add(patrolPad);

  // Cozy Red-and-White Timber First-Aid Cabin right behind the bay at (90.5, 0, -34), facing West (-X)
  const patrolLodge = new THREE.Group();
  patrolLodge.position.set(90.5, 0, -34);
  const pBody = new THREE.Mesh(
    new THREE.BoxGeometry(7.2, 4.6, 10.4),
    flatMat(0xf8fafc, 0.86, 0.02, { map: getCommercialWallTexture(3, 1.5) ?? undefined })
  );
  pBody.position.y = 2.3;
  pBody.castShadow = true;
  pBody.receiveShadow = true;
  patrolLodge.add(pBody);

  const pTimberLower = new THREE.Mesh(new THREE.BoxGeometry(7.4, 1.85, 10.6), redPatrolMat);
  pTimberLower.position.y = 0.92;
  patrolLodge.add(pTimberLower);

  // Snow-capped steep red-and-white gable roof
  for (const side of [-1, 1]) {
    const rSlab = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.26, 6.6), redPatrolMat);
    rSlab.position.set(0, 5.75, side * 2.65);
    rSlab.rotation.x = side * 0.52;
    rSlab.castShadow = true;
    const rSnow = new THREE.Mesh(new THREE.BoxGeometry(8.7, 0.3, 6.7), snowCapMat);
    rSnow.position.set(0, 6.02, side * 2.65);
    rSnow.rotation.x = side * 0.52;
    patrolLodge.add(rSlab, rSnow);
  }

  // Glowing 3D Red Cross Beacon mounted high on roof & West facade!
  const crossGlowMat = new THREE.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 1.45,
    roughness: 0.3,
    flatShading: true,
  });
  const crossBack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 2.2, 2.2), snowCapMat);
  crossBack.position.set(-3.75, 5.2, 0);
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.58, 1.75), crossGlowMat);
  crossH.position.set(-3.82, 5.2, 0);
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.36, 1.75, 0.58), crossGlowMat);
  crossV.position.set(-3.82, 5.2, 0);
  patrolLodge.add(crossBack, crossH, crossV);

  const patrolSignTex = createAlpineSignTexture(
    'SKI PATROL FIRST AID',
    'STRANDED SKIER RESCUE BAY',
    '#991b1b',
    '#ffffff',
    '#ffffff',
    768,
    144
  );
  const patrolSignFace = new THREE.MeshStandardMaterial({
    map: patrolSignTex,
    roughness: 0.42,
    flatShading: true,
  });
  const patrolSign = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.45, 8.6), [
    patrolSignFace,
    patrolSignFace,
    redPatrolMat,
    redPatrolMat,
    redPatrolMat,
    redPatrolMat,
  ]);
  patrolSign.position.set(-3.75, 3.35, 0);
  patrolLodge.add(patrolSign);

  mtnCasters.add(patrolLodge);
  addStaticBox(world, 90.5, 2.6, -34, 3.7, 2.6, 5.3);

  // --- 6. Summit Après-Ski Lodge (`summitLodgeZone`: center (242, 42, -8), radius 9.5) ---
  const summitLodgeZone: TipZoneInfo = {
    center: new THREE.Vector3(242, summitY, -8),
    radius: 9.5,
  };

  // Pulsing Golden VIP Après-Ski Bay Ring on Summit Plateau at (242, 42.078, -8)
  const summitOuterMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
  });
  const summitOuter = new THREE.Mesh(new THREE.RingGeometry(5.1, 6.0, 36), summitOuterMat);
  summitOuter.rotation.x = -Math.PI / 2;
  summitOuter.position.set(summitLodgeZone.center.x, summitY + 0.078, summitLodgeZone.center.z);
  summitOuter.userData.noMerge = true;

  const summitInnerMat = new THREE.MeshBasicMaterial({
    color: 0xf97316,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
  });
  const summitInner = new THREE.Mesh(new THREE.RingGeometry(4.25, 4.98, 36), summitInnerMat);
  summitInner.rotation.x = -Math.PI / 2;
  summitInner.position.set(summitLodgeZone.center.x, summitY + 0.074, summitLodgeZone.center.z);
  summitInner.userData.noMerge = true;

  summitOuter.onBeforeRender = () => {
    const t = performance.now() * 0.0044;
    const pulse = 0.94 + Math.sin(t) * 0.065;
    summitOuter.scale.set(pulse, pulse, 1);
    summitInner.scale.set(pulse, pulse, 1);
    const wave = Math.sin(t) * 0.5 + 0.5;
    summitOuterMat.opacity = 0.5 + wave * 0.42;
    summitInnerMat.opacity = 0.5 + (1 - wave) * 0.42;
  };
  mtnGround.add(summitOuter, summitInner);

  const summitPad = new THREE.Mesh(
    new THREE.CircleGeometry(4.2, 32),
    new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
    })
  );
  summitPad.rotation.x = -Math.PI / 2;
  summitPad.position.set(summitLodgeZone.center.x, summitY + 0.064, summitLodgeZone.center.z);
  mtnGround.add(summitPad);

  // Grand Wooden Summit Après-Ski Lodge perched at (252, 42, -8), facing West (-X)!
  const summitLodge = new THREE.Group();
  summitLodge.position.set(252, summitY, -8);
  const sD = 10.0;
  const sW = 19.0;
  const sH = 6.8;

  const sPlinth = new THREE.Mesh(new THREE.BoxGeometry(sD + 0.6, 1.0, sW + 0.6), rockMatB);
  sPlinth.position.y = 0.5;
  sPlinth.castShadow = true;
  sPlinth.receiveShadow = true;
  summitLodge.add(sPlinth);

  const sWalls = new THREE.Mesh(new THREE.BoxGeometry(sD, sH, sW), timberMat);
  sWalls.position.y = sH / 2 + 0.5;
  sWalls.castShadow = true;
  sWalls.receiveShadow = true;
  summitLodge.add(sWalls);

  // Warm glowing panoramic alpine lodge windows facing West (-X) across the valley!
  for (const wz of [-6.4, -2.4, 2.4, 6.4]) {
    for (const wy of [2.6, 5.1]) {
      const wf = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.75, 2.8), darkTimberMat);
      wf.position.set(-sD / 2 - 0.05, wy, wz);
      const wp = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.4, 2.4), warmWinMat);
      wp.position.set(-sD / 2 - 0.08, wy, wz);
      summitLodge.add(wf, wp);
    }
  }

  // Steep snow-capped grand A-frame roof over the Summit Lodge
  const summitRoofMat = flatMat(0x2f3e46, 0.86, 0.02, {
    map: getRoofTexture('shingle', 3, 2) ?? undefined,
  });
  for (const side of [-1, 1]) {
    const rSlab = new THREE.Mesh(new THREE.BoxGeometry(13.2, 0.34, 13.0), summitRoofMat);
    rSlab.position.set(0, sH + 2.6, side * 5.2);
    rSlab.rotation.x = side * 0.52;
    rSlab.castShadow = true;
    const rSnow = new THREE.Mesh(new THREE.BoxGeometry(13.35, 0.42, 13.15), snowCapMat);
    rSnow.position.set(0, sH + 2.95, side * 5.2);
    rSnow.rotation.x = side * 0.52;
    summitLodge.add(rSlab, rSnow);
  }

  // Tall Glowing Stone Fireplace Chimney with warm roaring fire hearth!
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(2.6, 12.2, 2.8), rockMatA);
  chimney.position.set(0.8, 6.1, -sW / 2 - 0.9);
  chimney.castShadow = true;
  summitLodge.add(chimney);

  const chimneySnow = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.4, 3.1), snowCapMat);
  chimneySnow.position.set(0.8, 12.35, -sW / 2 - 0.9);
  summitLodge.add(chimneySnow);

  const fireGlow = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 1.6, 1.4),
    new THREE.MeshStandardMaterial({
      color: 0xff922b,
      emissive: 0xf97316,
      emissiveIntensity: 1.85,
      roughness: 0.3,
      flatShading: true,
    })
  );
  fireGlow.position.set(-0.55, 1.65, -sW / 2 - 0.9);
  summitLodge.add(fireGlow);

  // Wooden Outdoor Après-Ski Deck & Ski Racks with colorful skis!
  const deck = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.4, sW + 1.2), darkTimberMat);
  deck.position.set(-sD / 2 - 1.7, 0.2, 0);
  deck.receiveShadow = true;
  summitLodge.add(deck);

  const skiColors = [0xdc2626, 0x2563eb, 0xfacc15, 0x10b981, 0xf97316];
  for (let r = 0; r < 5; r++) {
    const ski = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 1.9, 0.08),
      flatMat(skiColors[r % skiColors.length], 0.45)
    );
    ski.position.set(-sD / 2 - 2.9, 1.32, -6.5 + r * 0.72);
    ski.rotation.z = 0.16;
    summitLodge.add(ski);
  }

  // Prominent "SUMMIT APRÈS-SKI LODGE" Sign facing West (-X)
  const summitSignTex = createAlpineSignTexture(
    'SUMMIT APRÈS-SKI LODGE',
    'VIP SHUTTLE DROP-OFF • HOT FONDUE & FIREPLACE',
    '#451a03',
    '#facc15',
    '#fef9c3'
  );
  const summitSignFace = new THREE.MeshStandardMaterial({
    map: summitSignTex,
    roughness: 0.42,
    flatShading: true,
  });
  const summitSign = new THREE.Mesh(new THREE.BoxGeometry(0.38, 2.1, 14.8), [
    summitSignFace,
    summitSignFace,
    darkTimberMat,
    darkTimberMat,
    darkTimberMat,
    darkTimberMat,
  ]);
  summitSign.position.set(-sD / 2 - 0.35, 7.6, 0);
  summitLodge.add(summitSign);

  mtnCasters.add(summitLodge);
  addStaticBox(world, 252, summitY + 3.8, -8, sD / 2 + 0.2, 3.8, sW / 2 + 0.2);

  // --- 7. 4 Destructible & Doc-Ock Grabbable Alpine Ski Patrol Huts ('ski_hut') ---
  const skiHutSpawns: Array<[number, number, number, number]> = [
    [92, 24, Math.PI / 2, 0xdc2626],
    [144, -49, Math.PI / 2, 0x2563eb],
    [186, 47, Math.PI / 2, 0xdc2626],
    [240, 32, Math.PI / 2, 0x059669],
  ];
  for (const [hx, hz, yaw, color] of skiHutSpawns) {
    destructibleSpawns.push({
      kind: 'tower',
      towerStyle: 'ski_hut',
      x: hx,
      z: hz,
      yaw,
      color,
    });
  }

  // --- 8. Evergreen Snow-Dusted Pine Trees lining the Mountain Slope Flanks & Summit (x = 104..240) ---
  const mountainPines: Array<[number, number]> = [
    [104, -120],
    [126, -124],
    [150, -122],
    [176, -118],
    [204, -114],
    [232, -110],
    [240, -76],
    [108, -54],
    [134, -56],
    [164, -52],
    [192, -52],
    [220, -54],
    [238, -48],
    [106, 2],
    [134, 4],
    [166, 2],
    [198, 4],
    [222, 3],
    [108, 60],
    [134, 66],
    [162, 62],
    [190, 58],
    [216, 62],
    [238, 60],
    [114, 92],
    [146, 94],
    [178, 88],
    [210, 86],
    [236, 86],
    [90, -88],
    [90, -114],
    [90, 52],
  ];
  for (let i = 0; i < mountainPines.length; i++) {
    destructibleSpawns.push({
      kind: 'tree',
      x: mountainPines[i][0],
      z: mountainPines[i][1],
      yaw: i * 1.15,
      treeVariant: 'pine',
    });
  }

  // --- 9. 8 Black Ice Patches across Key Village Avenues & Intersections + NW Frozen Skating Rink ---
  const roadIcePatches: SandTrapZone[] = [
    { x: 76, z: 0, radiusX: 6.2, radiusZ: 7.5 },
    { x: 76, z: 38, radiusX: 5.5, radiusZ: 8.5 },
    { x: 76, z: -56, radiusX: 5.5, radiusZ: 8.0 },
    { x: 0, z: 0, radiusX: 6.8, radiusZ: 6.8 },
    { x: 0, z: -42, radiusX: 5.5, radiusZ: 8.5 },
    { x: 38, z: -76, radiusX: 8.5, radiusZ: 5.4 },
    { x: -6, z: 76, radiusX: 8.2, radiusZ: 5.4 },
    { x: -76, z: -76, radiusX: 6.5, radiusZ: 6.5 },
  ];

  const blackIceMat = new THREE.MeshStandardMaterial({
    color: 0xa5f3fc,
    roughness: 0.08,
    metalness: 0.25,
    transparent: true,
    opacity: 0.68,
    flatShading: false,
  });
  for (let i = 0; i < roadIcePatches.length; i++) {
    const ice = roadIcePatches[i];
    const sheet = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 0.02, 20), blackIceMat);
    sheet.position.set(ice.x, 0.025, ice.z);
    sheet.scale.set(ice.radiusX, 1, ice.radiusZ);
    sheet.receiveShadow = true;
    sheet.userData.noMerge = true;
    mtnGround.add(sheet);
  }

  // Include the NW Frozen Skating Rink (-22, 0, -21) in iceZones so isOnIce returns true on the rink too!
  const iceZones: SandTrapZone[] = [
    ...roadIcePatches,
    { x: -22, z: -21, radiusX: 7.8, radiusZ: 6.0 },
  ];

  // --- 10. 8 Sculpted Roadside Snowbanks piled along Road Shoulders & Curves ---
  const snowbankZones: SandTrapZone[] = [
    { x: 85.5, z: 68, radiusX: 3.4, radiusZ: 5.2 },
    { x: 85.5, z: -70, radiusX: 3.4, radiusZ: 5.0 },
    { x: 85.5, z: -136, radiusX: 3.5, radiusZ: 5.4 },
    { x: -9.8, z: 66, radiusX: 3.2, radiusZ: 4.8 },
    { x: 9.8, z: -86, radiusX: 3.2, radiusZ: 4.8 },
    { x: -66.5, z: 9.5, radiusX: 3.6, radiusZ: 4.4 },
    { x: -66.5, z: 66, radiusX: 3.6, radiusZ: 4.6 },
    { x: -16, z: -157.5, radiusX: 5.6, radiusZ: 3.2 },
  ];

  const snowbankGroup = new THREE.Group();
  const snowbankShadeMat = flatMat(0xdbeafe, 0.88);
  for (let i = 0; i < snowbankZones.length; i++) {
    const sb = snowbankZones[i];
    const moundBase = new THREE.Mesh(new THREE.DodecahedronGeometry(1.0, 0), snowbankShadeMat);
    moundBase.position.set(sb.x, 0.16, sb.z);
    moundBase.scale.set(sb.radiusX * 0.95, 0.55, sb.radiusZ * 0.92);
    moundBase.rotation.y = i * 0.6;
    moundBase.castShadow = false;
    moundBase.receiveShadow = true;
    snowbankGroup.add(moundBase);

    const moundTop = new THREE.Mesh(new THREE.DodecahedronGeometry(1.0, 0), snowCapMat);
    moundTop.position.set(sb.x + (i % 2 === 0 ? 0.35 : -0.35), 0.42, sb.z);
    moundTop.scale.set(sb.radiusX * 0.72, 0.58, sb.radiusZ * 0.7);
    moundTop.rotation.y = i * 1.1;
    moundTop.castShadow = false;
    moundTop.receiveShadow = true;
    snowbankGroup.add(moundTop);

    const driftPuff = new THREE.Mesh(new THREE.DodecahedronGeometry(1.0, 0), snowCapMat);
    driftPuff.position.set(sb.x - (i % 2 === 0 ? 0.4 : -0.4), 0.32, sb.z + (sb.radiusZ > sb.radiusX ? 1.2 : 0));
    driftPuff.scale.set(sb.radiusX * 0.55, 0.45, sb.radiusZ * 0.48);
    driftPuff.castShadow = false;
    driftPuff.receiveShadow = true;
    snowbankGroup.add(driftPuff);
  }
  mergeStaticChildren(snowbankGroup, { castShadow: false, receiveShadow: true, freezeMatrix: true });
  mtnGround.add(snowbankGroup);

  staticGroundGroup.add(mtnGround);
  staticCastersGroup.add(mtnCasters);

  return {
    alpine: {
      enabled: true,
      slopeStartX,
      summitStartX,
      summitY,
      liftBasePos,
      liftSummitPos,
      iceZones,
      snowbankZones,
    },
    skiPatrolZone,
    summitLodgeZone,
  };
}

/**
 * Area 51 Classified North Base: Secret UFO Launch Pad at (-118, 0, -182), radius 11.0!
 * Positioned cleanly in the NW Classified Sector with wide tarmac access to z = -210 & z = -138.
 */
function createArea51LaunchPadBlock(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[]
): TipZoneInfo {
  const launchGround = new THREE.Group();
  const launchCasters = new THREE.Group();

  const padCenter = new THREE.Vector3(-118, 0, -182);
  const padRadius = 11.0;

  const concreteMat = flatMat(0x70767c, 0.9);
  const darkConcreteMat = flatMat(0x3f454b, 0.92);
  const steelMat = flatMat(0x343a40, 0.62, 0.38);
  const oliveMat = flatMat(0x556052, 0.85);
  const hazardMat = flatMat(0xeab308, 0.58);
  const cyanGlowMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: 0x06b6d4,
    emissiveIntensity: 1.5,
    roughness: 0.25,
    flatShading: true,
  });
  const greenGlowMat = new THREE.MeshStandardMaterial({
    color: 0x4ade80,
    emissive: 0x22c55e,
    emissiveIntensity: 1.45,
    roughness: 0.25,
    flatShading: true,
  });
  const floodLampMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xe0f2fe,
    emissiveIntensity: 1.8,
    roughness: 0.2,
    flatShading: true,
  });

  // Main reinforced launch tarmac slab (x in [-146, -96], z in [-201, -163])
  const tarmac = new THREE.Mesh(new THREE.BoxGeometry(50.0, 0.05, 38.0), concreteMat);
  tarmac.position.set(-121, 0.015, -182);
  tarmac.receiveShadow = true;
  launchGround.add(tarmac);

  // Taxiway connectors joining Launch Pad cleanly to Main Runway (z = -138) & North Perimeter Rd (z = -210)
  const southTaxi = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.045, 22.0), concreteMat);
  southTaxi.position.set(-118, 0.012, -154);
  southTaxi.receiveShadow = true;
  launchGround.add(southTaxi);

  const northTaxi = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.045, 8.0), concreteMat);
  northTaxi.position.set(-118, 0.012, -203);
  northTaxi.receiveShadow = true;
  launchGround.add(northTaxi);

  // Raised octagonal blast-deflector concrete launch deck
  const blastBase = new THREE.Mesh(
    new THREE.CylinderGeometry(12.2, 13.0, 0.14, 16),
    darkConcreteMat
  );
  blastBase.position.set(padCenter.x, 0.06, padCenter.z);
  blastBase.receiveShadow = true;
  launchGround.add(blastBase);

  const innerDeck = new THREE.Mesh(
    new THREE.CylinderGeometry(9.8, 10.0, 0.16, 24),
    flatMat(0x4c535a, 0.88)
  );
  innerDeck.position.set(padCenter.x, 0.075, padCenter.z);
  innerDeck.receiveShadow = true;
  launchGround.add(innerDeck);

  // Pulsing glowing cyan/emerald saucer landing ring!
  const pulseRingMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
  });
  const pulseRing = new THREE.Mesh(new THREE.RingGeometry(7.5, 8.9, 36), pulseRingMat);
  pulseRing.rotation.x = -Math.PI / 2;
  pulseRing.position.set(padCenter.x, 0.165, padCenter.z);
  pulseRing.userData.noMerge = true;
  pulseRing.onBeforeRender = () => {
    const t = performance.now() * 0.0042;
    const s = 0.94 + Math.sin(t) * 0.06;
    pulseRing.scale.set(s, s, 1);
    pulseRingMat.opacity = 0.55 + (Math.sin(t) * 0.5 + 0.5) * 0.4;
  };
  launchGround.add(pulseRing);

  const innerGlowRing = new THREE.Mesh(new THREE.RingGeometry(4.0, 4.6, 32), greenGlowMat);
  innerGlowRing.rotation.x = -Math.PI / 2;
  innerGlowRing.position.set(padCenter.x, 0.164, padCenter.z);
  launchGround.add(innerGlowRing);

  // Stenciled "UFO LAUNCH PAD" markings north & south of the landing circle
  const stencilMat = new THREE.MeshStandardMaterial({
    map: createRunwayStencilTexture('UFO LAUNCH PAD', '#38ff8c', 512, 144),
    transparent: true,
    roughness: 0.82,
    depthWrite: false,
  });
  for (const sz of [padCenter.z + 15.2, padCenter.z - 15.2]) {
    const st = new THREE.Mesh(new THREE.PlaneGeometry(13.5, 3.6), stencilMat);
    st.rotation.x = -Math.PI / 2;
    st.position.set(padCenter.x, 0.055, sz);
    st.receiveShadow = true;
    st.userData.noMerge = true;
    launchGround.add(st);
  }

  // Hazard entry stripe along South taxiway mouth
  const hazardTex = createHazardStripeTexture();
  const hazardStripMat = new THREE.MeshStandardMaterial({
    map: hazardTex,
    roughness: 0.78,
    flatShading: true,
  });
  const entryStripe = new THREE.Mesh(new THREE.PlaneGeometry(15.6, 1.3), hazardStripMat);
  entryStripe.rotation.x = -Math.PI / 2;
  entryStripe.position.set(-118, 0.055, -163.5);
  entryStripe.receiveShadow = true;
  launchGround.add(entryStripe);

  // 4 Tall Launch Floodlight Towers flanking the pad corners (well outside driving lanes!)
  const towerOffsets: Array<[number, number, number]> = [
    [-14.5, -14.5, Math.PI * 0.25],
    [14.5, -14.5, -Math.PI * 0.25],
    [-14.5, 14.5, Math.PI * 0.75],
    [14.5, 14.5, -Math.PI * 0.75],
  ];
  for (const [ox, oz, aimYaw] of towerOffsets) {
    const tx = padCenter.x + ox;
    const tz = padCenter.z + oz;
    const tGrp = new THREE.Group();
    tGrp.position.set(tx, 0, tz);
    tGrp.rotation.y = aimYaw;

    const base = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.9, 1.4), darkConcreteMat);
    base.position.y = 0.45;
    tGrp.add(base);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 9.6, 6), steelMat);
    mast.position.y = 5.1;
    mast.castShadow = true;
    tGrp.add(mast);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.28, 0.55, 6), hazardMat);
    band.position.y = 2.0;
    tGrp.add(band);

    const lightBar = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.65, 0.5), steelMat);
    lightBar.position.set(0, 9.75, 0.25);
    lightBar.rotation.x = 0.42;
    tGrp.add(lightBar);

    const lampFace = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.42, 0.14), floodLampMat);
    lampFace.position.set(0, 9.62, 0.52);
    lampFace.rotation.x = 0.42;
    tGrp.add(lampFace);

    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), cyanGlowMat);
    beacon.position.set(0, 10.35, 0);
    tGrp.add(beacon);

    launchCasters.add(tGrp);
    addStaticBox(world, tx, 2.5, tz, 0.75, 2.5, 0.75);
  }

  // Telemetry / Launch Control Bunker Hut on West flank (x = -139, z = -182)
  const hutX = -139;
  const hutZ = -182;
  const hutBody = new THREE.Mesh(new THREE.BoxGeometry(7.2, 4.0, 11.4), oliveMat);
  hutBody.position.set(hutX, 2.0, hutZ);
  hutBody.castShadow = true;
  hutBody.receiveShadow = true;
  launchCasters.add(hutBody);
  addStaticBox(world, hutX, 2.0, hutZ, 3.65, 2.0, 5.75);

  const hutRoof = new THREE.Mesh(new THREE.BoxGeometry(7.8, 0.45, 12.0), darkConcreteMat);
  hutRoof.position.set(hutX, 4.2, hutZ);
  launchCasters.add(hutRoof);

  const hutWindow = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.05, 7.6), cyanGlowMat);
  hutWindow.position.set(hutX + 3.62, 2.65, hutZ);
  launchCasters.add(hutWindow);

  // Prominent overhead "UFO LAUNCH PAD — SECTOR 51" signboard atop Launch Control
  const padSignTex = createArea51SignTexture(
    'UFO LAUNCH PAD',
    'SAUCER EXTRACTION & TELEMETRY ZONE',
    '#141c1f',
    '#22d3ee',
    '#38ff8c',
    1024,
    176
  );
  const padSignFace = new THREE.MeshStandardMaterial({
    map: padSignTex,
    roughness: 0.45,
    flatShading: true,
  });
  const padSign = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.85, 10.6), [
    padSignFace,
    padSignFace,
    steelMat,
    steelMat,
    steelMat,
    steelMat,
  ]);
  padSign.position.set(hutX + 3.4, 5.35, hutZ);
  launchCasters.add(padSign);

  // 1 Radar Watchtower overlooking the NE corner of the Launch Pad compound
  destructibleSpawns.push({
    kind: 'tower',
    towerStyle: 'radar_tower',
    x: -100,
    z: -196,
    yaw: -Math.PI * 0.35,
    color: 0xeab308,
  });

  staticGroundGroup.add(launchGround);
  staticCastersGroup.add(launchCasters);
  return { center: padCenter, radius: padRadius };
}

/**
 * Area 51 Classified North Base: Bio-Lab Containment Bunker & Drop-Off Pad at (118, 0, -182), radius 10.0!
 * Armored bunker sits immediately East at (137, 0, -182) facing West (-X) onto the glowing Biohazard Pad,
 * aligning airlock front face cleanly with doorway `area51_lab` at (127.4, 0, -182.0)!
 */
function createArea51ContainmentBlock(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[]
): TipZoneInfo {
  const labGround = new THREE.Group();
  const labCasters = new THREE.Group();

  const bunkerX = 137;
  const bunkerZ = -182;
  const dropCenter = new THREE.Vector3(118, 0, -182);
  const dropRadius = 10.0;

  const concreteMat = flatMat(0x747a7f, 0.9);
  const darkConcreteMat = flatMat(0x454b52, 0.92);
  const bunkerWallMat = flatMat(0x7e8378, 0.88, 0.04, {
    map: getCommercialWallTexture(4, 1.5) ?? undefined,
  });
  const roofSteelMat = flatMat(0x3a4146, 0.78, 0.25, {
    map: getRoofTexture('corrugated', 4, 2.5) ?? undefined,
  });
  const steelMat = flatMat(0x2f353b, 0.65, 0.35);
  const hazardMat = flatMat(0xeab308, 0.58);
  const bioGreenGlow = new THREE.MeshStandardMaterial({
    color: 0x4ade80,
    emissive: 0x22c55e,
    emissiveIntensity: 1.5,
    roughness: 0.25,
    flatShading: true,
  });
  const amberGlow = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.4,
    roughness: 0.28,
    flatShading: true,
  });

  // Reinforced concrete compound apron (x in [101, 145], z in [-201, -163])
  const apron = new THREE.Mesh(new THREE.BoxGeometry(44.0, 0.05, 38.0), concreteMat);
  apron.position.set(123, 0.015, -182);
  apron.receiveShadow = true;
  labGround.add(apron);

  // Taxiway connectors joining Bio-Lab cleanly to Main Runway (z = -138) & North Perimeter Rd (z = -210)
  const southTaxi = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.045, 22.0), concreteMat);
  southTaxi.position.set(118, 0.012, -154);
  southTaxi.receiveShadow = true;
  labGround.add(southTaxi);

  const northTaxi = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.045, 8.0), concreteMat);
  northTaxi.position.set(118, 0.012, -203);
  northTaxi.receiveShadow = true;
  labGround.add(northTaxi);

  // Hazard entry stripe along South taxiway mouth
  const hazardTex = createHazardStripeTexture();
  const hazardStripMat = new THREE.MeshStandardMaterial({
    map: hazardTex,
    roughness: 0.78,
    flatShading: true,
  });
  const entryStripe = new THREE.Mesh(new THREE.PlaneGeometry(15.6, 1.3), hazardStripMat);
  entryStripe.rotation.x = -Math.PI / 2;
  entryStripe.position.set(118, 0.055, -163.5);
  entryStripe.receiveShadow = true;
  labGround.add(entryStripe);

  // Glowing pulsing amber/emerald Biohazard Drop-Off Pad at (118, 0, -182)
  const padSlab = new THREE.Mesh(new THREE.BoxGeometry(18.0, 0.08, 19.0), darkConcreteMat);
  padSlab.position.set(dropCenter.x, 0.04, dropCenter.z);
  padSlab.receiveShadow = true;
  labGround.add(padSlab);

  const bioRingMat = new THREE.MeshBasicMaterial({
    color: 0x38ff8c,
    transparent: true,
    opacity: 0.8,
    side: THREE.DoubleSide,
  });
  const bioRing = new THREE.Mesh(new THREE.RingGeometry(6.0, 7.2, 36), bioRingMat);
  bioRing.rotation.x = -Math.PI / 2;
  bioRing.position.set(dropCenter.x, 0.095, dropCenter.z);
  bioRing.userData.noMerge = true;
  bioRing.onBeforeRender = () => {
    const t = performance.now() * 0.004;
    const s = 0.95 + Math.sin(t) * 0.06;
    bioRing.scale.set(s, s, 1);
    bioRingMat.opacity = 0.5 + (Math.sin(t) * 0.5 + 0.5) * 0.42;
  };
  labGround.add(bioRing);

  const innerBioRing = new THREE.Mesh(new THREE.RingGeometry(3.6, 4.1, 28), amberGlow);
  innerBioRing.rotation.x = -Math.PI / 2;
  innerBioRing.position.set(dropCenter.x, 0.094, dropCenter.z);
  labGround.add(innerBioRing);

  const padStencilMat = new THREE.MeshStandardMaterial({
    map: createRunwayStencilTexture('CONTAINMENT LAB', '#facc15', 512, 144),
    transparent: true,
    roughness: 0.82,
    depthWrite: false,
  });
  const padStencil = new THREE.Mesh(new THREE.PlaneGeometry(13.0, 3.4), padStencilMat);
  padStencil.rotation.x = -Math.PI / 2;
  padStencil.position.set(dropCenter.x, 0.092, dropCenter.z + 11.2);
  padStencil.userData.noMerge = true;
  labGround.add(padStencil);

  // --- Armored Concrete Bio-Lab Containment Bunker Building (22m W x 12m D x 6.4m H) rotated to face West (-X)! ---
  // With rotY = -Math.PI / 2: local +Z maps to world -X (airlock faces West onto the Biohazard Pad!)
  const bldg = new THREE.Group();
  bldg.position.set(bunkerX, 0, bunkerZ);
  bldg.rotation.y = -Math.PI / 2;

  const mainHull = new THREE.Mesh(new THREE.BoxGeometry(22.0, 6.4, 12.0), bunkerWallMat);
  mainHull.position.y = 3.2;
  mainHull.castShadow = true;
  mainHull.receiveShadow = true;
  bldg.add(mainHull);
  addStaticBox(world, bunkerX, 3.2, bunkerZ, 6.1, 3.2, 11.1);

  // Sloped armored corner buttresses & thick roof parapet
  for (const sx of [-10.8, -4.0, 4.0, 10.8]) {
    for (const sz of [-6.1, 6.1]) {
      const buttress = new THREE.Mesh(new THREE.BoxGeometry(1.1, 6.6, 0.9), darkConcreteMat);
      buttress.position.set(sx, 3.3, sz);
      buttress.castShadow = true;
      bldg.add(buttress);
    }
  }

  const parapet = new THREE.Mesh(new THREE.BoxGeometry(22.8, 0.72, 12.8), darkConcreteMat);
  parapet.position.y = 6.55;
  bldg.add(parapet);

  const hazardBand = new THREE.Mesh(new THREE.BoxGeometry(22.4, 0.34, 12.4), hazardMat);
  hazardBand.position.y = 5.9;
  bldg.add(hazardBand);

  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(21.2, 0.5, 11.2), roofSteelMat);
  roofCap.position.y = 6.85;
  bldg.add(roofCap);

  // Rooftop Glowing Green Bio-Containment Specimen Dome & twin filtration towers
  const domeBase = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 3.9, 1.1, 14), steelMat);
  domeBase.position.set(0, 7.55, -0.4);
  bldg.add(domeBase);

  const bioDome = new THREE.Mesh(
    new THREE.SphereGeometry(3.15, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
    bioGreenGlow
  );
  bioDome.position.set(0, 8.0, -0.4);
  bldg.add(bioDome);

  for (const fx of [-7.2, 7.2]) {
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 2.8, 10), steelMat);
    stack.position.set(fx, 8.3, -1.2);
    stack.castShadow = true;
    bldg.add(stack);

    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), amberGlow);
    beacon.position.set(fx, 9.95, -1.2);
    bldg.add(beacon);
  }

  // Front Steel Airlock Entrance Vestibule facing West (-X => local +Z at z = +5.9..+8.3 => world x = 128.7..131.1)
  // Leaves world x = 127.4, z = -182.0 completely clear for doorway `area51_lab`!
  const airlock = new THREE.Mesh(new THREE.BoxGeometry(5.8, 4.2, 2.4), steelMat);
  airlock.position.set(0, 2.1, 7.1);
  airlock.castShadow = true;
  bldg.add(airlock);
  addStaticBox(world, bunkerX - 7.1, 2.1, bunkerZ, 1.25, 2.1, 2.95);

  const airlockDoor = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.9, 0.25), darkConcreteMat);
  airlockDoor.position.set(0, 1.48, 8.28);
  bldg.add(airlockDoor);

  const airlockGlowFrame = new THREE.Mesh(new THREE.BoxGeometry(3.0, 3.25, 0.16), bioGreenGlow);
  airlockGlowFrame.position.set(0, 1.64, 8.22);
  bldg.add(airlockGlowFrame);

  // Armored lab observation slits on front facade
  for (const wx of [-7.2, 7.2]) {
    const slit = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.85, 0.22), bioGreenGlow);
    slit.position.set(wx, 3.4, 6.05);
    bldg.add(slit);
  }

  // Prominent "CONTAINMENT LAB — HANGAR 18 ALIEN LAB" signboard above airlock
  const labSignTex = createArea51SignTexture(
    'CONTAINMENT LAB',
    'HANGAR 18 BIO-RESEARCH & ALIEN LAB',
    '#151c17',
    '#eab308',
    '#38ff8c',
    1024,
    176
  );
  const labSignFace = new THREE.MeshStandardMaterial({
    map: labSignTex,
    roughness: 0.42,
    flatShading: true,
  });
  const labSign = new THREE.Mesh(new THREE.BoxGeometry(15.6, 2.3, 0.46), [
    steelMat,
    steelMat,
    steelMat,
    steelMat,
    labSignFace,
    labSignFace,
  ]);
  labSign.position.set(0, 5.15, 6.55);
  bldg.add(labSign);

  labCasters.add(bldg);

  // 1 Radar Watchtower guarding the NW corner of the Containment compound
  destructibleSpawns.push({
    kind: 'tower',
    towerStyle: 'radar_tower',
    x: 106,
    z: -196,
    yaw: Math.PI * 0.35,
    color: 0xeab308,
  });

  staticGroundGroup.add(labGround);
  staticCastersGroup.add(labCasters);
  return { center: dropCenter, radius: dropRadius };
}

/**
 * Builds the 4 HUGE Open Drive-Through Aircraft Hangars inside the Classified North Base!
 * - Each hangar is 24m wide x 24m long, 9.2m tall vaulted corrugated-steel shell.
 * - 14m+ wide clear drive-through corridor & 8.55m clear headroom — ZERO colliders across the road!
 * - SOLID WALK-ON ROOF DECK COLLIDER: static CANNON.Box slab at y = 8.95m (thickness 0.8m -> y = 8.55..9.35m)
 *   so the Mech & driver can jetpack/land solidly on top of every hangar roof without falling through!
 * - Inside each hangar's side bay: a classic metallic Flying Saucer (UFO) with glass dome, landing struts & glowing plasma ring!
 * - Stenciled portal signs (HANGAR 18, HANGAR 51, HANGAR 23, HANGAR 09) + overhead interior strip lights + rooftop maintenance deck!
 */
function createArea51Hangars(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World
): Area51HangarInfo[] {
  const hangarSpecs: Array<{
    id: string;
    label: string;
    centerX: number;
    centerZ: number;
    roadAxis: 'x' | 'z';
    /** +1 or -1 side bay (in local +X lateral axis) where the parked UFO sits */
    ufoSide: 1 | -1;
  }> = [
    // Hangar Row Ave West (E-W at z = -96) -> rotY = PI/2, ufoSide = 1 puts UFO in North side bay (z = -105.5)
    { id: 'hangar_18', label: 'HANGAR 18', centerX: -75, centerZ: -96, roadAxis: 'x', ufoSide: 1 },
    // Hangar Row Ave East (E-W at z = -96) -> rotY = PI/2, ufoSide = 1 puts UFO in North side bay (z = -105.5)
    { id: 'hangar_51', label: 'HANGAR 51', centerX: 75, centerZ: -96, roadAxis: 'x', ufoSide: 1 },
    // Hangar 23 Runway West (N-S at x = -75) -> rotY = 0, ufoSide = -1 puts UFO in West side bay (x = -84.5)
    { id: 'hangar_23', label: 'HANGAR 23', centerX: -75, centerZ: -162, roadAxis: 'z', ufoSide: -1 },
    // Hangar 09 Runway East (N-S at x = +75) -> rotY = 0, ufoSide = 1 puts UFO in East side bay (x = +84.5)
    { id: 'hangar_09', label: 'HANGAR 09', centerX: 75, centerZ: -162, roadAxis: 'z', ufoSide: 1 },
  ];

  const hangarW = 24.0; // lateral width across road (±12m; center ±7m = 14m open road corridor!)
  const hangarL = 24.0; // length along road direction
  const wallH = 5.2;
  const archRise = 4.0; // crown reaches y = 9.2m!
  const shellThick = 0.72;
  const halfW = hangarW / 2; // 12.0
  const halfL = hangarL / 2; // 12.0

  // Shared materials for lean draw-call batching across all 4 hangars
  const corrugatedTex = getRoofTexture('corrugated', 0.35, 0.35);
  const shellMat = flatMat(0x889094, 0.76, 0.28, {
    map: corrugatedTex ?? undefined,
  });
  const ribSteelMat = flatMat(0x3a4046, 0.65, 0.38);
  const roofDeckMat = flatMat(0x4b535c, 0.82, 0.22);
  const bayFloorMat = flatMat(0x5b6168, 0.9);
  const hazardMat = flatMat(0xeab308, 0.55);
  const darkHazardMat = flatMat(0x1f2328, 0.75);
  const redBeaconMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xef4444,
    emissiveIntensity: 1.85,
    roughness: 0.2,
    flatShading: true,
  });
  const stripLightMat = new THREE.MeshStandardMaterial({
    color: 0xeafff5,
    emissive: 0xb8ffe0,
    emissiveIntensity: 1.7,
    roughness: 0.2,
    flatShading: true,
  });
  const ufoSilverMat = flatMat(0xd4dce2, 0.26, 0.72);
  const ufoRimMat = flatMat(0x9aa6b0, 0.32, 0.68);
  const ufoDomeMat = new THREE.MeshStandardMaterial({
    color: 0x67e8f9,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.48,
    roughness: 0.14,
    metalness: 0.25,
    flatShading: true,
  });
  const ufoPlasmaMat = new THREE.MeshStandardMaterial({
    color: 0x38ff8c,
    emissive: 0x22c55e,
    emissiveIntensity: 1.85,
    roughness: 0.2,
    flatShading: true,
  });

  // Prebuild reusable hollow vaulted hangar arch geometry (open front & back portals!)
  const archShape = new THREE.Shape();
  const segs = 16;
  const outerR = halfW + 0.2;
  const innerR = halfW - shellThick;
  archShape.moveTo(-outerR, 0);
  archShape.lineTo(-outerR, wallH);
  for (let s = 1; s <= segs; s++) {
    const theta = Math.PI - (s / segs) * Math.PI;
    archShape.lineTo(Math.cos(theta) * outerR, wallH + Math.sin(theta) * archRise);
  }
  archShape.lineTo(outerR, 0);
  archShape.lineTo(innerR, 0);
  archShape.lineTo(innerR, wallH);
  for (let s = segs - 1; s >= 0; s--) {
    const theta = Math.PI - (s / segs) * Math.PI;
    archShape.lineTo(Math.cos(theta) * innerR, wallH + Math.sin(theta) * (archRise - shellThick));
  }
  archShape.lineTo(-innerR, 0);
  archShape.closePath();

  const archShellGeo = new THREE.ExtrudeGeometry(archShape, {
    depth: hangarL,
    bevelEnabled: false,
  });
  archShellGeo.translate(0, 0, -halfL);

  const hangarInfos: Area51HangarInfo[] = [];

  for (const spec of hangarSpecs) {
    // Local convention: road drives along local Z (±halfL); side bays sit at local X = ±7..±12!
    // When roadAxis === 'z', rotY = 0 (local +X = world +X, local +Z = world +Z).
    // When roadAxis === 'x', rotY = Math.PI / 2 (local +X = world -Z, local +Z = world +X).
    const rotY = spec.roadAxis === 'x' ? Math.PI / 2 : 0;

    const hGround = new THREE.Group();
    hGround.position.set(spec.centerX, 0, spec.centerZ);
    hGround.rotation.y = rotY;

    const hCasters = new THREE.Group();
    hCasters.position.set(spec.centerX, 0, spec.centerZ);
    hCasters.rotation.y = rotY;

    // 1. Concrete side-bay floor aprons flanking the 12m road (local X in [-12.4..-6.1] and [+6.1..+12.4])
    for (const side of [-1, 1] as const) {
      const baySlab = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.06, hangarL + 1.4), bayFloorMat);
      baySlab.position.set(side * 9.2, 0.02, 0);
      baySlab.receiveShadow = true;
      hGround.add(baySlab);

      // Yellow safety lane divider line separating the 14m driving corridor from the side bay
      const dividerLine = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.02, hangarL + 0.6),
        hazardMat
      );
      dividerLine.position.set(side * 7.05, 0.055, 0);
      hGround.add(dividerLine);
    }

    // 2. Vaulted Corrugated-Steel Hangar Arch Shell (100% open front & back portals!)
    const shellMesh = new THREE.Mesh(archShellGeo, shellMat);
    shellMesh.castShadow = true;
    shellMesh.receiveShadow = true;
    hCasters.add(shellMesh);

    // Flat reinforced steel rooftop walk-on maintenance deck atop the arch crown (y = 9.26m, matching top of roof collider!)
    const roofDeck = new THREE.Mesh(
      new THREE.BoxGeometry(15.2, 0.22, hangarL - 0.3),
      roofDeckMat
    );
    roofDeck.position.set(0, 9.24, 0);
    roofDeck.castShadow = true;
    roofDeck.receiveShadow = true;
    hCasters.add(roofDeck);

    // Yellow rooftop deck edge safety trim & 4 corner aviation warning beacons
    for (const side of [-1, 1] as const) {
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.26, hangarL - 0.3), hazardMat);
      trim.position.set(side * 7.6, 9.26, 0);
      hCasters.add(trim);

      for (const bz of [-halfL + 0.8, halfL - 0.8]) {
        const beaconPost = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.65, 6), ribSteelMat);
        beaconPost.position.set(side * 7.4, 9.65, bz);
        hCasters.add(beaconPost);

        const beaconLamp = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), redBeaconMat);
        beaconLamp.position.set(side * 7.4, 10.05, bz);
        hCasters.add(beaconLamp);
      }
    }

    // Structural dark steel portal frames & exterior arch ribs at front, middle & rear
    for (const rz of [-halfL + 0.25, 0, halfL - 0.25]) {
      for (const side of [-1, 1] as const) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.95, wallH + 0.6, 0.65), ribSteelMat);
        col.position.set(side * (halfW - 0.22), (wallH + 0.6) / 2, rz);
        col.castShadow = true;
        hCasters.add(col);
      }
    }

    // Yellow-and-black hazard bumper pillars on the outer side-bay flanks of both portals (clear of ±7m corridor!)
    for (const pz of [-halfL, halfL]) {
      for (const side of [-1, 1] as const) {
        const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.62, 2.4, 0.62), hazardMat);
        bumper.position.set(side * 11.4, 1.2, pz);
        hCasters.add(bumper);

        const darkStripe = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.55, 0.66), darkHazardMat);
        darkStripe.position.set(side * 11.4, 1.25, pz);
        hCasters.add(darkStripe);
      }
    }

    // 3. Stenciled Portal Signs (`HANGAR 18`, `HANGAR 51`, `HANGAR 23`, `HANGAR 09`) on BOTH portals (y = 8.15m, clear headroom!)
    const signTex = createArea51SignTexture(
      spec.label,
      'SECTOR 51 — RESTRICTED AIRCRAFT BAY',
      '#1a1e22',
      '#facc15',
      '#fde047',
      1024,
      176
    );
    const signFaceMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.45,
      flatShading: true,
    });
    for (const pz of [-halfL - 0.16, halfL + 0.16]) {
      const signBoard = new THREE.Mesh(new THREE.BoxGeometry(11.8, 1.75, 0.34), [
        ribSteelMat,
        ribSteelMat,
        ribSteelMat,
        ribSteelMat,
        signFaceMat,
        signFaceMat,
      ]);
      signBoard.position.set(0, 8.22, pz);
      signBoard.userData.noMerge = true;
      hCasters.add(signBoard);
    }

    // 4. Overhead Interior Hangar Strip Lights running down the vaulted ceiling (y = 8.35m)
    for (const lz of [-7.5, 0, 7.5]) {
      for (const lx of [-3.4, 3.4]) {
        const lightTube = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.18, 4.6), stripLightMat);
        lightTube.position.set(lx, 8.28, lz);
        hCasters.add(lightTube);
      }
    }

    // 5. Classic Metallic Parked Flying Saucer (UFO) inside the spacious side bay (local X = ufoSide * 9.5, clear of ±7m lanes!)
    const ufoLocalX = spec.ufoSide * 9.5;
    const ufoGroup = new THREE.Group();
    ufoGroup.position.set(ufoLocalX, 0, 0);

    // 3 angled landing struts + circular landing feet resting cleanly on concrete bay floor
    for (let s = 0; s < 3; s++) {
      const a = (s / 3) * Math.PI * 2 + 0.35;
      const sx = Math.cos(a) * 1.35;
      const sz = Math.sin(a) * 1.35;
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 1.35, 6), ribSteelMat);
      strut.position.set(sx * 0.78, 0.68, sz * 0.78);
      strut.rotation.z = -Math.cos(a) * 0.28;
      strut.rotation.x = Math.sin(a) * 0.28;
      strut.castShadow = true;
      ufoGroup.add(strut);

      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.12, 8), ribSteelMat);
      foot.position.set(sx, 0.08, sz);
      ufoGroup.add(foot);
    }

    // Metallic lower saucer hull & wide beveled silver disc (diameter 4.3m => extends ±2.15m -> local X in [7.35..11.65]!)
    const lowerHull = new THREE.Mesh(new THREE.CylinderGeometry(2.12, 1.18, 0.56, 16), ufoRimMat);
    lowerHull.position.y = 1.32;
    lowerHull.castShadow = true;
    ufoGroup.add(lowerHull);

    const upperHull = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 2.16, 0.58, 16), ufoSilverMat);
    upperHull.position.y = 1.88;
    upperHull.castShadow = true;
    ufoGroup.add(upperHull);

    const eqRing = new THREE.Mesh(new THREE.TorusGeometry(2.14, 0.1, 6, 16), ufoRimMat);
    eqRing.rotation.x = Math.PI / 2;
    eqRing.position.y = 1.6;
    ufoGroup.add(eqRing);

    // Glossy cyan glass cockpit dome
    const cockpitDome = new THREE.Mesh(
      new THREE.SphereGeometry(1.14, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.54),
      ufoDomeMat
    );
    cockpitDome.position.y = 2.14;
    ufoGroup.add(cockpitDome);

    // Glowing neon-green/cyan plasma propulsion ring underneath + rim beacon nodes
    const plasmaRing = new THREE.Mesh(new THREE.TorusGeometry(1.22, 0.14, 6, 16), ufoPlasmaMat);
    plasmaRing.rotation.x = Math.PI / 2;
    plasmaRing.position.y = 1.02;
    ufoGroup.add(plasmaRing);

    const plasmaCore = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.14, 12), ufoPlasmaMat);
    plasmaCore.position.y = 0.98;
    ufoGroup.add(plasmaCore);

    for (let p = 0; p < 8; p++) {
      const a = (p / 8) * Math.PI * 2;
      const orb = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), ufoPlasmaMat);
      orb.position.set(Math.cos(a) * 2.14, 1.62, Math.sin(a) * 2.14);
      ufoGroup.add(orb);
    }

    hCasters.add(ufoGroup);

    // 6. Physics Colliders — Outer side walls (±11.75m), parked UFO bay, AND SOLID WALK-ON ROOF DECK SLAB!
    const localToWorld = (lx: number, lz: number): [number, number] => {
      const c = Math.cos(rotY);
      const s = Math.sin(rotY);
      return [spec.centerX + lx * c + lz * s, spec.centerZ - lx * s + lz * c];
    };

    // Side walls rising cleanly from y = 0 to y = 8.6m so Mech/jetpack can't clip through side arches
    for (const side of [-1, 1] as const) {
      const [wx, wz] = localToWorld(side * 11.75, 0);
      addStaticBox(world, wx, 4.3, wz, 0.45, 4.3, halfL, rotY);
    }

    // SOLID WALK-ON ROOF DECK COLLIDER across top of hangar arch at y = 8.95m, thickness 0.8m (y = 8.55..9.35m)
    // Guarantees >= 8.4m clear drive-through height underneath AND solid jetpack/Mech landing on top!
    addStaticBox(world, spec.centerX, 8.95, spec.centerZ, halfW - 0.35, 0.4, halfL, rotY);

    // Compact static collider around the parked UFO inside its side bay (radius 2.0m -> stays outside ±7.5m!)
    const [ufoX, ufoZ] = localToWorld(ufoLocalX, 0);
    addStaticBox(world, ufoX, 1.45, ufoZ, 2.0, 1.45, 2.0, rotY);

    staticGroundGroup.add(hGround);
    staticCastersGroup.add(hCasters);

    hangarInfos.push({
      id: spec.id,
      label: spec.label,
      centerX: spec.centerX,
      centerZ: spec.centerZ,
      width: hangarW,
      length: hangarL,
      roadAxis: spec.roadAxis,
      ufoX,
      ufoZ,
    });
  }

  return hangarInfos;
}

/**
 * Builds the Fortified Perimeter Security Fence running East-West along z = -40 (x = -225 .. +225)
 * with solid static colliders on BOTH sides of the single 16m central opening (x = -8 .. +8),
 * plus the Main Security Checkpoint Gatehouse at (0, 0, -40) with twin fortified guard booths
 * and a high-clearance (y = 6.2m) overhead gantry canopy!
 */
function createArea51SecurityFenceAndCheckpoint(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World
): void {
  const fenceZ = -40;
  const wallGround = new THREE.Group();
  const wallCasters = new THREE.Group();

  const concreteBaseMat = flatMat(0x787d82, 0.92);
  const darkConcreteMat = flatMat(0x454b52, 0.9);
  const steelMat = flatMat(0x3a4046, 0.62, 0.38);
  const oliveMat = flatMat(0x556052, 0.85);
  const barbWireMat = flatMat(0xa3adb8, 0.42, 0.58);
  const hazardMat = flatMat(0xeab308, 0.58);
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.35,
    roughness: 0.16,
    metalness: 0.3,
    flatShading: true,
  });
  const redBeaconMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0xef4444,
    emissiveIntensity: 1.9,
    roughness: 0.2,
    flatShading: true,
  });
  const greenLampMat = new THREE.MeshStandardMaterial({
    color: 0x38ff8c,
    emissive: 0x22c55e,
    emissiveIntensity: 1.8,
    roughness: 0.2,
    flatShading: true,
  });
  const chainlinkMat = new THREE.MeshStandardMaterial({
    color: 0x6b747c,
    roughness: 0.72,
    metalness: 0.35,
    transparent: true,
    opacity: 0.52,
    side: THREE.DoubleSide,
  });
  const warningSignMat = new THREE.MeshStandardMaterial({
    map: createArea51SignTexture(
      'TOP SECRET — AUTHORIZED PERSONNEL ONLY',
      'LETHAL FORCE AUTHORIZED BEYOND THIS PERIMETER',
      '#181a1c',
      '#facc15',
      '#fde047',
      768,
      160
    ),
    roughness: 0.48,
    flatShading: true,
  });

  // 1. Twin East-West Fortified Perimeter Security Wall Wings: West [-225 .. -8] and East [+8 .. +225]
  const wings: Array<[number, number]> = [
    [-225, -8],
    [8, 225],
  ];
  for (const [x1, x2] of wings) {
    const len = x2 - x1;
    const cx = (x1 + x2) / 2;

    // Solid static physics collider blocking vehicles & players across the entire wing
    addStaticBox(world, cx, 3.5, fenceZ, len / 2, 3.5, 0.9);

    // Heavy stepped concrete blast jersey-barrier base (y = 0..1.4m)
    const lowerBase = new THREE.Mesh(new THREE.BoxGeometry(len, 0.75, 1.55), concreteBaseMat);
    lowerBase.position.set(cx, 0.375, fenceZ);
    lowerBase.receiveShadow = true;
    lowerBase.castShadow = true;
    wallCasters.add(lowerBase);

    const upperBase = new THREE.Mesh(new THREE.BoxGeometry(len, 0.7, 0.95), darkConcreteMat);
    upperBase.position.set(cx, 1.08, fenceZ);
    upperBase.receiveShadow = true;
    upperBase.castShadow = true;
    wallCasters.add(upperBase);

    // Semi-transparent chainlink security curtain above the concrete wall (y = 1.4..4.4m)
    const curtain = new THREE.Mesh(new THREE.BoxGeometry(len, 3.0, 0.1), chainlinkMat);
    curtain.position.set(cx, 2.9, fenceZ);
    curtain.userData.noMerge = true;
    wallGround.add(curtain);

    // Steel horizontal rails & 3 angled barbed-wire strands leaning South (+Z) to deter intruders
    for (const ry of [2.6, 4.35]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.16, 0.16), steelMat);
      rail.position.set(cx, ry, fenceZ);
      wallCasters.add(rail);
    }
    for (const [ry, offZ] of [
      [4.68, 0.25],
      [4.94, 0.5],
      [5.18, 0.72],
    ] as Array<[number, number]>) {
      const wire = new THREE.Mesh(new THREE.BoxGeometry(len, 0.06, 0.06), barbWireMat);
      wire.position.set(cx, ry, fenceZ + offZ);
      wallCasters.add(wire);
    }

    // Steel fence posts, angled barbed-wire outriggers, periodic beacons & TOP SECRET signs on South face!
    const step = 12;
    const count = Math.floor(len / step);
    for (let k = 0; k <= count; k++) {
      const px = x1 + k * step;
      if (px > x2 - 1.5 && k !== count) continue;

      const post = new THREE.Mesh(new THREE.BoxGeometry(0.26, 4.5, 0.26), steelMat);
      post.position.set(px, 2.25, fenceZ);
      wallCasters.add(post);

      const outrigger = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.05, 0.12), steelMat);
      outrigger.position.set(px, 4.78, fenceZ + 0.36);
      outrigger.rotation.x = 0.62;
      wallCasters.add(outrigger);

      // Red warning beacon every 3rd post
      if (k > 0 && k < count && k % 3 === 0) {
        const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.2, 0), redBeaconMat);
        beacon.position.set(px, 5.22, fenceZ + 0.68);
        wallCasters.add(beacon);
      }

      // Prominent yellow-black TOP SECRET warning signs along South face (+Z) every 2nd post!
      if (k > 0 && k < count && k % 2 === 1) {
        const sign = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.25, 0.16), [
          steelMat,
          steelMat,
          steelMat,
          steelMat,
          warningSignMat,
          steelMat,
        ]);
        sign.position.set(px, 2.85, fenceZ + 0.35);
        sign.userData.noMerge = true;
        wallCasters.add(sign);
      }
    }

    // Concrete elevated guard-post pillboxes spaced along the perimeter wall (at ±68 and ±148)
    const guardXs = x1 < 0 ? [-68, -148] : [68, 148];
    for (const gx of guardXs) {
      const pilBase = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.4, 3.4), darkConcreteMat);
      pilBase.position.set(gx, 2.2, fenceZ - 1.2);
      pilBase.castShadow = true;
      wallCasters.add(pilBase);
      addStaticBox(world, gx, 2.2, fenceZ - 1.2, 2.15, 2.2, 1.75);

      const pilCab = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.2, 3.8), oliveMat);
      pilCab.position.set(gx, 5.5, fenceZ - 1.2);
      pilCab.castShadow = true;
      wallCasters.add(pilCab);

      const pilWindow = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.85, 3.92), glassMat);
      pilWindow.position.set(gx, 5.6, fenceZ - 1.2);
      wallCasters.add(pilWindow);

      const pilRoof = new THREE.Mesh(new THREE.BoxGeometry(5.1, 0.36, 4.3), steelMat);
      pilRoof.position.set(gx, 6.72, fenceZ - 1.2);
      wallCasters.add(pilRoof);

      const pilBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), redBeaconMat);
      pilBeacon.position.set(gx, 7.15, fenceZ - 1.2);
      wallCasters.add(pilBeacon);
    }
  }

  // 2. MAIN SECURITY CHECKPOINT GATEHOUSE AT (0, 0, -40)
  // Central 16m roadway (x = -8 .. +8) stays 100% PHYSICALLY OPEN for Area51Manager's raising boom barrier!
  for (const side of [-1, 1] as const) {
    const bx = side * 10.5; // Booth spans x = ±8.7 .. ±12.3 (well outside ±8m!)
    const booth = new THREE.Group();
    booth.position.set(bx, 0, fenceZ);

    const hull = new THREE.Mesh(new THREE.BoxGeometry(3.6, 3.8, 5.4), oliveMat);
    hull.position.y = 1.9;
    hull.castShadow = true;
    hull.receiveShadow = true;
    booth.add(hull);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(3.75, 0.32, 5.55), hazardMat);
    trim.position.y = 0.55;
    booth.add(trim);

    const windowBand = new THREE.Mesh(new THREE.BoxGeometry(3.72, 1.15, 4.2), glassMat);
    windowBand.position.y = 2.45;
    booth.add(windowBand);

    const boothRoof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.35, 6.0), darkConcreteMat);
    boothRoof.position.y = 3.95;
    booth.add(boothRoof);

    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), redBeaconMat);
    beacon.position.set(0, 4.38, 0);
    booth.add(beacon);

    wallCasters.add(booth);
    addStaticBox(world, bx, 2.0, fenceZ, 1.85, 2.0, 2.75);

    // Heavy steel gantry support columns at x = ±9.2 (strictly outside ±8m open lane!)
    for (const cz of [-2.4, 2.4]) {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.65, 6.5, 0.65), steelMat);
      col.position.set(side * 9.2, 3.25, fenceZ + cz);
      col.castShadow = true;
      wallCasters.add(col);
    }

    // Yellow-black blast bollards protecting guard booth corners (at x = ±8.5, z = -36.6 & -43.4)
    for (const cz of [-3.4, 3.4]) {
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 1.15, 8), hazardMat);
      bollard.position.set(side * 8.5, 0.58, fenceZ + cz);
      wallCasters.add(bollard);
    }
  }

  // High-clearance overhead Checkpoint Gantry Canopy at y = 6.2m (clear height 6.0m underneath!)
  const gantryCanopy = new THREE.Mesh(new THREE.BoxGeometry(25.0, 1.15, 6.8), darkConcreteMat);
  gantryCanopy.position.set(0, 6.6, fenceZ);
  gantryCanopy.castShadow = true;
  gantryCanopy.receiveShadow = true;
  wallCasters.add(gantryCanopy);

  const gantryTrim = new THREE.Mesh(new THREE.BoxGeometry(25.2, 0.24, 7.0), hazardMat);
  gantryTrim.position.set(0, 6.08, fenceZ);
  wallCasters.add(gantryTrim);

  // Auto-fit Checkpoint Signboards on BOTH South (+Z) and North (-Z) faces of the overhead gantry!
  const gateSignTex = createArea51SignTexture(
    'AUTHORIZED BIN TRUCK ONLY • CLEARANCE OMEGA',
    'SECTOR 51 MAIN SECURITY CHECKPOINT',
    '#14181c',
    '#facc15',
    '#38ff8c',
    1280,
    192
  );
  const gateSignFace = new THREE.MeshStandardMaterial({
    map: gateSignTex,
    roughness: 0.42,
    flatShading: true,
  });
  for (const sz of [fenceZ + 3.55, fenceZ - 3.55]) {
    const signBoard = new THREE.Mesh(new THREE.BoxGeometry(21.6, 2.0, 0.28), [
      steelMat,
      steelMat,
      steelMat,
      steelMat,
      gateSignFace,
      gateSignFace,
    ]);
    signBoard.position.set(0, 7.45, sz);
    signBoard.userData.noMerge = true;
    wallCasters.add(signBoard);
  }

  // Overhead green/red lane clearance lamps above the 16m checkpoint roadway
  for (const lx of [-4.5, 0, 4.5]) {
    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(1.1, 0.22, 0.35),
      lx === 0 ? greenLampMat : redBeaconMat
    );
    lamp.position.set(lx, 5.95, fenceZ + 3.2);
    wallCasters.add(lamp);
  }

  staticGroundGroup.add(wallGround);
  staticCastersGroup.add(wallCasters);
}

/**
 * Builds all Classified North Base Experimental Test Pads, Drop-Off Zones, Flyable UFO Launch Circle,
 * Singularity Reactor Pad & Radioactive Testing Crater!
 */
function createArea51NorthBaseLandmarks(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World
): {
  smuggleDropZone: TipZoneInfo;
  securityDropZone: TipZoneInfo;
} {
  const lmGround = new THREE.Group();
  const lmCasters = new THREE.Group();

  const concreteMat = flatMat(0x70767c, 0.9);
  const darkConcreteMat = flatMat(0x3f454b, 0.92);
  const scorchedMat = flatMat(0x2a2724, 0.95);
  const steelMat = flatMat(0x343a40, 0.62, 0.38);
  const oliveMat = flatMat(0x556052, 0.85);
  const hazardMat = flatMat(0xeab308, 0.58);
  const barbWireMat = flatMat(0xa3adb8, 0.45, 0.55);
  const hazardTex = createHazardStripeTexture();
  const hazardStripMat = new THREE.MeshStandardMaterial({
    map: hazardTex,
    roughness: 0.78,
    flatShading: true,
  });
  const chainlinkMat = new THREE.MeshStandardMaterial({
    color: 0x6b747c,
    roughness: 0.72,
    metalness: 0.35,
    transparent: true,
    opacity: 0.5,
    side: THREE.DoubleSide,
  });

  const purpleGlowMat = new THREE.MeshStandardMaterial({
    color: 0xc084fc,
    emissive: 0xa855f7,
    emissiveIntensity: 1.65,
    roughness: 0.25,
    flatShading: true,
  });
  const blueGlowMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x2563eb,
    emissiveIntensity: 1.65,
    roughness: 0.25,
    flatShading: true,
  });
  const cyanGlowMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: 0x06b6d4,
    emissiveIntensity: 1.55,
    roughness: 0.25,
    flatShading: true,
  });
  const greenGlowMat = new THREE.MeshStandardMaterial({
    color: 0x4ade80,
    emissive: 0x22c55e,
    emissiveIntensity: 1.5,
    roughness: 0.28,
    flatShading: true,
  });
  const amberGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.5,
    roughness: 0.28,
    flatShading: true,
  });

  // Helper to stamp a clean stenciled concrete test pad
  const addStencilPlate = (x: number, z: number, text: string, color: string, w = 11.5, h = 3.1, rotY = 0) => {
    const mat = new THREE.MeshStandardMaterial({
      map: createRunwayStencilTexture(text, color, 512, 144),
      transparent: true,
      roughness: 0.82,
      depthWrite: false,
    });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    plate.rotation.order = 'YXZ';
    plate.rotation.x = -Math.PI / 2;
    plate.rotation.y = rotY;
    plate.position.set(x, 0.088, z);
    plate.userData.noMerge = true;
    lmGround.add(plate);
  };

  // --- 1. DISCREET SECRET DROP ZONE tucked behind Hangar 18 at (-126, 0, -96), radius 8.5 ---
  const smuggleDropZone: TipZoneInfo = {
    center: new THREE.Vector3(-126, 0, -96),
    radius: 8.5,
  };
  const smuggleSlab = new THREE.Mesh(new THREE.BoxGeometry(19.0, 0.07, 19.0), darkConcreteMat);
  smuggleSlab.position.set(-126, 0.035, -96);
  smuggleSlab.receiveShadow = true;
  lmGround.add(smuggleSlab);

  const smuggleRingMat = new THREE.MeshBasicMaterial({
    color: 0xc084fc,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
  });
  const smuggleRing = new THREE.Mesh(new THREE.RingGeometry(5.5, 6.8, 36), smuggleRingMat);
  smuggleRing.rotation.x = -Math.PI / 2;
  smuggleRing.position.set(-126, 0.09, -96);
  smuggleRing.userData.noMerge = true;
  smuggleRing.onBeforeRender = () => {
    const t = performance.now() * 0.0045;
    const s = 0.94 + Math.sin(t) * 0.06;
    smuggleRing.scale.set(s, s, 1);
    smuggleRingMat.opacity = 0.52 + (Math.sin(t) * 0.5 + 0.5) * 0.42;
  };
  lmGround.add(smuggleRing);

  const smuggleInnerRing = new THREE.Mesh(new THREE.RingGeometry(3.1, 3.55, 28), purpleGlowMat);
  smuggleInnerRing.rotation.x = -Math.PI / 2;
  smuggleInnerRing.position.set(-126, 0.088, -96);
  lmGround.add(smuggleInnerRing);
  addStencilPlate(-126, -88.2, 'SECRET DROP', '#c084fc', 11.5, 3.0);

  // Discreet stealth cargo crate stack & glowing purple beacon on West rim (x = -138, z = -96; clear of r = 8.5!)
  const crateStack = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.4, 7.6), flatMat(0x2e2a3b, 0.85));
  crateStack.position.set(-138.2, 1.2, -96);
  crateStack.castShadow = true;
  lmCasters.add(crateStack);
  addStaticBox(world, -138.2, 1.2, -96, 1.65, 1.2, 3.85);

  const smuggleSignMat = new THREE.MeshStandardMaterial({
    map: createArea51SignTexture(
      'SECRET DROP ZONE',
      'CONSPIRACY SMUGGLE EXTRACTION POINT',
      '#1e1428',
      '#a855f7',
      '#e9d5ff',
      768,
      160
    ),
    roughness: 0.45,
    flatShading: true,
  });
  const smuggleSign = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.4, 6.8), [
    smuggleSignMat,
    smuggleSignMat,
    steelMat,
    steelMat,
    steelMat,
    steelMat,
  ]);
  smuggleSign.position.set(-136.5, 3.15, -96);
  smuggleSign.userData.noMerge = true;
  lmCasters.add(smuggleSign);

  const smuggleBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), purpleGlowMat);
  smuggleBeacon.position.set(-138.2, 4.1, -96);
  lmCasters.add(smuggleBeacon);

  // --- 2. BASE SECURITY TURN-IN ZONE beside Checkpoint Gate at (22, 0, -52), radius 8.5 ---
  const securityDropZone: TipZoneInfo = {
    center: new THREE.Vector3(22, 0, -52),
    radius: 8.5,
  };
  const secApron = new THREE.Mesh(new THREE.BoxGeometry(26.0, 0.06, 17.0), concreteMat);
  secApron.position.set(20, 0.025, -52);
  secApron.receiveShadow = true;
  lmGround.add(secApron);

  const secPad = new THREE.Mesh(new THREE.BoxGeometry(14.5, 0.08, 13.0), darkConcreteMat);
  secPad.position.set(22, 0.04, -52);
  secPad.receiveShadow = true;
  lmGround.add(secPad);

  const secRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
  });
  const secRing = new THREE.Mesh(new THREE.RingGeometry(5.2, 6.4, 36), secRingMat);
  secRing.rotation.x = -Math.PI / 2;
  secRing.position.set(22, 0.095, -52);
  secRing.userData.noMerge = true;
  secRing.onBeforeRender = () => {
    const t = performance.now() * 0.0042;
    const s = 0.94 + Math.sin(t) * 0.06;
    secRing.scale.set(s, s, 1);
    secRingMat.opacity = 0.52 + (Math.sin(t) * 0.5 + 0.5) * 0.42;
  };
  lmGround.add(secRing);

  const secInnerRing = new THREE.Mesh(new THREE.RingGeometry(2.9, 3.35, 28), blueGlowMat);
  secInnerRing.rotation.x = -Math.PI / 2;
  secInnerRing.position.set(22, 0.092, -52);
  lmGround.add(secInnerRing);
  addStencilPlate(22, -57.2, 'SECURITY TURN-IN', '#38bdf8', 11.8, 2.8);

  // Armored MP Turn-In Booth on East flank of Security Drop Zone (x = 32.8, z = -49.5; clear of r = 8.5!)
  const mpBooth = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.4, 6.2), oliveMat);
  mpBooth.position.set(32.8, 1.7, -49.5);
  mpBooth.castShadow = true;
  lmCasters.add(mpBooth);
  addStaticBox(world, 32.8, 1.7, -49.5, 2.15, 1.7, 3.15);

  const secSignMat = new THREE.MeshStandardMaterial({
    map: createArea51SignTexture(
      'SECURITY TURN-IN',
      'REPORT INTRUDERS • MILITARY POLICE DESK',
      '#101b29',
      '#38bdf8',
      '#bae6fd',
      768,
      160
    ),
    roughness: 0.45,
    flatShading: true,
  });
  const secSign = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.4, 6.0), [
    secSignMat,
    secSignMat,
    steelMat,
    steelMat,
    steelMat,
    steelMat,
  ]);
  secSign.position.set(30.6, 4.1, -49.5);
  secSign.userData.noMerge = true;
  lmCasters.add(secSign);

  const secBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.3, 0), blueGlowMat);
  secBeacon.position.set(32.8, 4.1, -49.5);
  lmCasters.add(secBeacon);

  // --- 3. STARGATE ALPHA (-140, 0, -138) & STARGATE BETA (140, 0, -138) TEST PADS ---
  const stargatePads: Array<{ x: number; z: number; label: string; color: string; signSide: number }> = [
    { x: -140, z: -138, label: 'STARGATE ALPHA', color: '#38bdf8', signSide: 1 },
    { x: 140, z: -138, label: 'STARGATE BETA', color: '#c084fc', signSide: -1 },
  ];
  for (const sg of stargatePads) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(15.0, 0.08, 16.0), darkConcreteMat);
    pad.position.set(sg.x, 0.035, sg.z);
    pad.receiveShadow = true;
    lmGround.add(pad);

    const hBorder = new THREE.Mesh(new THREE.PlaneGeometry(14.0, 1.1), hazardStripMat);
    hBorder.rotation.order = 'YXZ';
    hBorder.rotation.x = -Math.PI / 2;
    hBorder.rotation.y = Math.PI / 2;
    hBorder.position.set(sg.x + sg.signSide * 7.2, 0.085, sg.z);
    lmGround.add(hBorder);

    addStencilPlate(sg.x + sg.signSide * 4.5, sg.z, sg.label, sg.color, 11.2, 2.8, Math.PI / 2);
  }

  // --- 4. ORBITAL ENERGY BEAM TEST RIG PAD at (0, 0, -152) ---
  const beamPad = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 9.2, 0.12, 12), darkConcreteMat);
  beamPad.position.set(0, 0.05, -152);
  beamPad.receiveShadow = true;
  lmGround.add(beamPad);

  const beamScorch = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.6, 0.06, 16), scorchedMat);
  beamScorch.position.set(0, 0.1, -152);
  lmGround.add(beamScorch);

  const beamRing = new THREE.Mesh(new THREE.RingGeometry(5.8, 6.4, 32), amberGlowMat);
  beamRing.rotation.x = -Math.PI / 2;
  beamRing.position.set(0, 0.12, -152);
  lmGround.add(beamRing);
  addStencilPlate(0, -160.2, 'ENERGY BEAM TEST', '#fbbf24', 11.2, 2.8);

  // --- 5. ANTI-GRAVITY LEVITATION TEST PAD at (-34, 0, -118) ---
  const agApron = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.06, 16.0), concreteMat);
  agApron.position.set(-34, 0.025, -118);
  agApron.receiveShadow = true;
  lmGround.add(agApron);

  const agPad = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 7.2, 0.1, 16), darkConcreteMat);
  agPad.position.set(-34, 0.055, -118);
  agPad.receiveShadow = true;
  lmGround.add(agPad);

  const agRing = new THREE.Mesh(new THREE.RingGeometry(4.6, 5.3, 32), cyanGlowMat);
  agRing.rotation.x = -Math.PI / 2;
  agRing.position.set(-34, 0.115, -118);
  lmGround.add(agRing);

  const agInner = new THREE.Mesh(new THREE.RingGeometry(2.1, 2.45, 24), greenGlowMat);
  agInner.rotation.x = -Math.PI / 2;
  agInner.position.set(-34, 0.115, -118);
  lmGround.add(agInner);
  addStencilPlate(-34, -110.2, 'ANTI-GRAV PAD', '#22d3ee', 10.6, 2.8);

  // --- 6. FENCED-OFF SINGULARITY REACTOR PAD at (38, 0, -196) ---
  // 14m x 14m hazard pad (x = 31..45, z = -203..-189), chainlink fenced on N/W/E with wide 8m open South entry!
  const bhX = 38;
  const bhZ = -196;
  const bhSlab = new THREE.Mesh(new THREE.BoxGeometry(15.0, 0.08, 15.0), darkConcreteMat);
  bhSlab.position.set(bhX, 0.04, bhZ);
  bhSlab.receiveShadow = true;
  lmGround.add(bhSlab);

  // Hazard stripe perimeter frame around Singularity Reactor Pad
  for (const hz of [-7.1, 7.1]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(14.8, 0.9), hazardStripMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(bhX, 0.088, bhZ + hz);
    lmGround.add(strip);
  }
  for (const hx of [-7.1, 7.1]) {
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(14.8, 0.9), hazardStripMat);
    strip.rotation.order = 'YXZ';
    strip.rotation.x = -Math.PI / 2;
    strip.rotation.y = Math.PI / 2;
    strip.position.set(bhX + hx, 0.088, bhZ);
    lmGround.add(strip);
  }

  const bhRing = new THREE.Mesh(new THREE.RingGeometry(4.2, 4.9, 32), purpleGlowMat);
  bhRing.rotation.x = -Math.PI / 2;
  bhRing.position.set(bhX, 0.09, bhZ);
  lmGround.add(bhRing);
  addStencilPlate(bhX, bhZ + 9.2, 'SINGULARITY REACTOR', '#c084fc', 13.0, 3.0);

  // Fenced enclosure on North, West, East + short South wings (leaving 8m entry at x = 34..42, z = -189!)
  const bhFenceSegs: Array<{ x: number; z: number; lx: number; lz: number }> = [
    { x: bhX, z: bhZ - 7.3, lx: 14.8, lz: 0.2 }, // North fence
    { x: bhX - 7.3, z: bhZ, lx: 0.2, lz: 14.8 }, // West fence
    { x: bhX + 7.3, z: bhZ, lx: 0.2, lz: 14.8 }, // East fence
    { x: bhX - 5.65, z: bhZ + 7.3, lx: 3.5, lz: 0.2 }, // South-West wing
    { x: bhX + 5.65, z: bhZ + 7.3, lx: 3.5, lz: 0.2 }, // South-East wing
  ];
  for (const seg of bhFenceSegs) {
    const footing = new THREE.Mesh(new THREE.BoxGeometry(seg.lx + 0.16, 0.45, seg.lz + 0.16), concreteMat);
    footing.position.set(seg.x, 0.225, seg.z);
    lmGround.add(footing);

    const meshWall = new THREE.Mesh(new THREE.BoxGeometry(seg.lx, 2.7, seg.lz), chainlinkMat);
    meshWall.position.set(seg.x, 1.8, seg.z);
    meshWall.userData.noMerge = true;
    lmGround.add(meshWall);

    const topRail = new THREE.Mesh(new THREE.BoxGeometry(seg.lx + 0.08, 0.14, seg.lz + 0.08), steelMat);
    topRail.position.set(seg.x, 3.15, seg.z);
    lmCasters.add(topRail);

    const wire = new THREE.Mesh(new THREE.BoxGeometry(seg.lx, 0.06, seg.lz), barbWireMat);
    wire.position.set(seg.x, 3.45, seg.z);
    lmCasters.add(wire);

    addStaticBox(world, seg.x, 1.8, seg.z, Math.max(0.25, seg.lx / 2), 1.8, Math.max(0.25, seg.lz / 2));
  }

  // Overhead Singularity Reactor Warning Sign across the 8m open South entry (y = 4.2m, clear walk/drive under!)
  for (const sx of [bhX - 3.9, bhX + 3.9]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.32, 4.6, 0.32), steelMat);
    post.position.set(sx, 2.3, bhZ + 7.3);
    lmCasters.add(post);
  }
  const bhSignMat = new THREE.MeshStandardMaterial({
    map: createArea51SignTexture(
      'SINGULARITY REACTOR • OMEGA',
      'BLACK HOLE GENERATOR — EXTREME GRAVITY HAZARD',
      '#1a1224',
      '#a855f7',
      '#facc15',
      960,
      168
    ),
    roughness: 0.44,
    flatShading: true,
  });
  const bhSign = new THREE.Mesh(new THREE.BoxGeometry(8.6, 1.45, 0.24), [
    steelMat,
    steelMat,
    steelMat,
    steelMat,
    bhSignMat,
    bhSignMat,
  ]);
  bhSign.position.set(bhX, 4.45, bhZ + 7.3);
  bhSign.userData.noMerge = true;
  lmCasters.add(bhSign);

  // --- 7. WIDE OPEN FLYABLE UFO HANGAR 18 APRON LAUNCH CIRCLE at (-52, 0, -76) ---
  // 100% open sky overhead so players walk up, board [G], and take off cleanly without hitting a roof!
  const ufoApron = new THREE.Mesh(new THREE.BoxGeometry(22.0, 0.06, 18.0), concreteMat);
  ufoApron.position.set(-52, 0.025, -76);
  ufoApron.receiveShadow = true;
  lmGround.add(ufoApron);

  const ufoPadDisk = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.6, 0.09, 24), darkConcreteMat);
  ufoPadDisk.position.set(-52, 0.05, -76);
  ufoPadDisk.receiveShadow = true;
  lmGround.add(ufoPadDisk);

  const ufoPadRing = new THREE.Mesh(new THREE.RingGeometry(5.6, 6.4, 36), cyanGlowMat);
  ufoPadRing.rotation.x = -Math.PI / 2;
  ufoPadRing.position.set(-52, 0.1, -76);
  lmGround.add(ufoPadRing);

  const ufoPadInner = new THREE.Mesh(new THREE.RingGeometry(2.6, 3.0, 28), greenGlowMat);
  ufoPadInner.rotation.x = -Math.PI / 2;
  ufoPadInner.position.set(-52, 0.1, -76);
  lmGround.add(ufoPadInner);

  for (let p = 0; p < 8; p++) {
    const a = (p / 8) * Math.PI * 2;
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, 0.22, 8), p % 2 === 0 ? cyanGlowMat : greenGlowMat);
    lamp.position.set(-52 + Math.cos(a) * 7.6, 0.16, -76 + Math.sin(a) * 7.6);
    lmGround.add(lamp);
  }
  addStencilPlate(-52, -68.2, 'UFO LAUNCH APRON', '#38ff8c', 12.2, 2.8);

  // --- 8. CLASSIFIED RADIOACTIVE TESTING CRATER inside North Base at (34, 0, -118) ---
  const crX = 34;
  const crZ = -118;
  const crApron = new THREE.Mesh(new THREE.BoxGeometry(24.0, 0.05, 22.0), concreteMat);
  crApron.position.set(crX, 0.02, crZ);
  crApron.receiveShadow = true;
  lmGround.add(crApron);

  const crRim = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 9.0, 0.3, 16), darkConcreteMat);
  crRim.position.set(crX, 0.14, crZ);
  crRim.receiveShadow = true;
  lmGround.add(crRim);

  const crScorch = new THREE.Mesh(new THREE.CylinderGeometry(6.6, 7.0, 0.24, 16), scorchedMat);
  crScorch.position.set(crX, 0.18, crZ);
  lmGround.add(crScorch);

  const crCore = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.8, 0.12, 14), greenGlowMat);
  crCore.position.set(crX, 0.26, crZ);
  lmGround.add(crCore);

  for (let b = 0; b < 8; b++) {
    const a = (b / 8) * Math.PI * 2;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.19, 1.0, 6), hazardMat);
    post.position.set(crX + Math.cos(a) * 9.2, 0.52, crZ + Math.sin(a) * 9.2);
    lmCasters.add(post);
  }

  staticGroundGroup.add(lmGround);
  staticCastersGroup.add(lmCasters);

  return { smuggleDropZone, securityDropZone };
}

function createClouds(scene: THREE.Scene): void {
  const cloudMat = flatMat(0xffffff, 0.95, 0.0);
  const cloudSpecs: [number, number, number, number][] = [
    [-95, 48, -80, 1.6],
    [-20, 52, -95, 1.8],
    [65, 46, -70, 1.5],
    [105, 50, -15, 1.4],
    [-110, 49, 15, 1.65],
    [-40, 54, -20, 1.5],
    [25, 50, 20, 1.7],
    [90, 47, 65, 1.45],
    [-85, 51, 85, 1.6],
    [0, 55, 95, 1.75],
    [55, 45, -110, 1.35],
    [-55, 46, 45, 1.4],
    [-75, 52, -145, 1.65],
    [15, 49, -155, 1.55],
    [95, 51, -135, 1.45],
  ];

  // Build 1 merged unit cloud geometry and render all 15 drifting clouds in 1 InstancedMesh draw call!
  const unitCloud = new THREE.Group();
  const puffs: [number, number, number, number][] = [
    [0, 0, 0, 4.4],
    [3.7, -0.4, 0.6, 3.2],
    [-3.5, -0.5, -0.4, 3.1],
    [1.4, 1.3, -0.5, 2.8],
    [-1.5, 0.9, 0.9, 2.6],
  ];
  for (const [px, py, pz, r] of puffs) {
    const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), cloudMat);
    puff.position.set(px, py, pz);
    puff.scale.set(1.2, 0.72, 1.0);
    unitCloud.add(puff);
  }
  mergeStaticChildren(unitCloud, { castShadow: false, receiveShadow: false });
  const mergedCloud = unitCloud.children[0] as THREE.Mesh;

  const inst = new THREE.InstancedMesh(
    mergedCloud.geometry,
    mergedCloud.material,
    cloudSpecs.length
  );
  inst.castShadow = false;
  inst.receiveShadow = false;
  inst.frustumCulled = false;

  const dummyPos = new THREE.Vector3();
  const dummyQuat = new THREE.Quaternion();
  const dummyScale = new THREE.Vector3();
  const dummyMat = new THREE.Matrix4();

  const updateCloudInstances = (t: number) => {
    for (let i = 0; i < cloudSpecs.length; i++) {
      const [baseX, cy, cz, scale] = cloudSpecs[i];
      const speed = 0.4 + (i % 3) * 0.2;
      const x = ((baseX + t * speed + 185) % 370) - 185;
      dummyPos.set(x, cy, cz);
      dummyScale.setScalar(scale);
      dummyMat.compose(dummyPos, dummyQuat, dummyScale);
      inst.setMatrixAt(i, dummyMat);
    }
    inst.instanceMatrix.needsUpdate = true;
  };
  updateCloudInstances(0);
  inst.onBeforeRender = () => {
    updateCloudInstances(performance.now() * 0.001);
  };
  scene.add(inst);
}

function createPerimeterWorld(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  destructibleSpawns: DestructibleSpawn[],
  isBayside: boolean,
  isAlpine = false,
  isArea51 = false
): void {
  // Rolling low-poly hills / towering alpine peaks / flat-topped red Nevada desert mesas around the far horizon!
  const hillColors = isArea51
    ? [0xb5533c, 0xc86d46, 0x9e4733, 0xd48454]
    : isAlpine
      ? [0x64748b, 0x475569, 0x526071]
      : isBayside
        ? [0x9ad177, 0x8fc96e, 0xb2df8a]
        : [0x82c96e, 0x70ba5f, 0x93d47b];
  const alpineSnowCapMat = isAlpine ? flatMat(0xf8fafc, 0.8) : null;
  const mesaCapMat = isArea51 ? flatMat(0xd99462, 0.94) : null;
  const mesaBandMat = isArea51 ? flatMat(0x8e3b2a, 0.95) : null;
  const hillCount = isArea51 ? 32 : 38;
  for (let i = 0; i < hillCount; i++) {
    const angle = (i / hillCount) * Math.PI * 2;
    if ((isBayside || isAlpine) && Math.cos(angle) > 0.22) continue;
    const dist = 212 + (i % 3) * 24;
    const hRadius = (isArea51 ? 32 : isAlpine ? 30 : 24) + (i % 4) * 7;
    const hHeight = (isArea51 ? 22 : isAlpine ? 28 : 14) + (i % 5) * (isArea51 ? 5.5 : isAlpine ? 7.5 : 4.5);
    const hx = Math.cos(angle) * dist;
    const hz = -18 + Math.sin(angle) * dist;

    if (isArea51) {
      // Dramatic flat-topped red Nevada mesa / desert butte with stratified rock bands!
      const topR = hRadius * (0.58 + (i % 3) * 0.08);
      const mesa = new THREE.Mesh(
        new THREE.CylinderGeometry(topR, hRadius, hHeight, 7),
        flatMat(hillColors[i % hillColors.length], 0.95)
      );
      mesa.position.set(hx, hHeight * 0.48, hz);
      mesa.rotation.y = angle;
      mesa.scale.set(1.25, 1, 0.88);
      mesa.receiveShadow = true;
      staticGroundGroup.add(mesa);

      if (mesaBandMat) {
        const strata = new THREE.Mesh(
          new THREE.CylinderGeometry(topR * 1.12, hRadius * 0.9, hHeight * 0.22, 7),
          mesaBandMat
        );
        strata.position.set(hx, hHeight * 0.56, hz);
        strata.rotation.y = angle;
        strata.scale.set(1.26, 1, 0.89);
        staticGroundGroup.add(strata);
      }

      if (mesaCapMat) {
        const cap = new THREE.Mesh(
          new THREE.CylinderGeometry(topR * 0.94, topR * 1.02, hHeight * 0.14, 7),
          mesaCapMat
        );
        cap.position.set(hx, hHeight * 0.92, hz);
        cap.rotation.y = angle;
        cap.scale.set(1.24, 1, 0.87);
        staticGroundGroup.add(cap);
      }
      continue;
    }

    const hill = new THREE.Mesh(
      new THREE.ConeGeometry(hRadius, hHeight, isAlpine ? 6 : 7),
      flatMat(hillColors[i % hillColors.length], 0.95)
    );
    hill.position.set(hx, hHeight * 0.42, hz);
    hill.rotation.y = angle;
    hill.receiveShadow = true;
    staticGroundGroup.add(hill);

    if (alpineSnowCapMat) {
      const snowTip = new THREE.Mesh(
        new THREE.ConeGeometry(hRadius * 0.56, hHeight * 0.52, 6),
        alpineSnowCapMat
      );
      snowTip.position.set(hx, hHeight * 0.68, hz);
      snowTip.rotation.y = angle;
      staticGroundGroup.add(snowTip);
    }
  }

  // Outer perimeter hedge & wooden rail boundary walls (or Area 51 military chainlink/barbed-wire security fence!)
  // In Bayside, visual hedges stop cleanly at the shoreline (x = 111) while invisible physics walls continue over the sea to x = 200!
  // In Alpine, visual snowy fences stop at the mountain base (x = 96), and tall 45m invisible perimeter walls enclose the Slope & Summit Plateau!
  const minX = -130;
  const maxX = isAlpine ? 96 : isBayside ? 111 : 130;
  const minZ = -168;
  const maxZ = 128;
  const spanX = maxX - minX;
  const centerX = (minX + maxX) / 2;
  const spanZ = maxZ - minZ;
  const centerZ = (minZ + maxZ) / 2;

  const hedgeMat = flatMat(isAlpine ? 0x1e5e3b : isBayside ? 0x46894c : 0x3a7d44, 0.92);
  const postMat = flatMat(isAlpine ? 0x5c3d2e : 0x8d6748, 0.9);
  const snowTrimMat = isAlpine ? flatMat(0xf8fafc, 0.8) : null;

  const fenceSteelMat = isArea51 ? flatMat(0x4b535a, 0.65, 0.35) : null;
  const fenceBaseMat = isArea51 ? flatMat(0x7c8082, 0.9) : null;
  const barbWireMat = isArea51 ? flatMat(0x9ca3af, 0.45, 0.55) : null;
  const chainlinkPanelMat = isArea51
    ? new THREE.MeshStandardMaterial({
        color: 0x6b747c,
        roughness: 0.72,
        metalness: 0.35,
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
      })
    : null;
  const topSecretSignMat = isArea51
    ? new THREE.MeshStandardMaterial({
        map: createArea51SignTexture(
          'TOP SECRET • AREA 51',
          'RESTRICTED MILITARY ZONE — KEEP OUT',
          '#181a1c',
          '#facc15',
          '#fde047',
          512,
          144
        ),
        roughness: 0.52,
        flatShading: true,
      })
    : null;

  const addPerimeterEdge = (x: number, z: number, lenX: number, lenZ: number) => {
    if (isArea51 && fenceSteelMat && fenceBaseMat && barbWireMat && chainlinkPanelMat) {
      const isAlongX = lenX > lenZ;
      const runLen = isAlongX ? lenX : lenZ;

      // Continuous low concrete perimeter kerb footing
      const footing = new THREE.Mesh(
        new THREE.BoxGeometry(isAlongX ? runLen : 0.7, 0.48, isAlongX ? 0.7 : runLen),
        fenceBaseMat
      );
      footing.position.set(x, 0.24, z);
      footing.receiveShadow = true;
      staticGroundGroup.add(footing);

      // Semi-transparent chainlink steel fence curtain (1 draw call per side, noMerge so alpha renders cleanly)
      const curtain = new THREE.Mesh(
        new THREE.BoxGeometry(isAlongX ? runLen : 0.08, 3.0, isAlongX ? 0.08 : runLen),
        chainlinkPanelMat
      );
      curtain.position.set(x, 1.98, z);
      curtain.userData.noMerge = true;
      staticGroundGroup.add(curtain);

      // Horizontal top/mid steel rails & 2 parallel barbed-wire strands angled inward
      for (const ry of [1.65, 3.45]) {
        const rail = new THREE.Mesh(
          new THREE.BoxGeometry(isAlongX ? runLen : 0.14, 0.14, isAlongX ? 0.14 : runLen),
          fenceSteelMat
        );
        rail.position.set(x, ry, z);
        staticCastersGroup.add(rail);
      }
      for (const [ry, off] of [
        [3.88, 0.26],
        [4.12, 0.48],
      ] as Array<[number, number]>) {
        const wire = new THREE.Mesh(
          new THREE.BoxGeometry(isAlongX ? runLen : 0.06, 0.06, isAlongX ? 0.06 : runLen),
          barbWireMat
        );
        const inwardSign = isAlongX ? (z < 0 ? 1 : -1) : x < 0 ? 1 : -1;
        wire.position.set(
          x + (isAlongX ? 0 : inwardSign * off),
          ry,
          z + (isAlongX ? inwardSign * off : 0)
        );
        staticCastersGroup.add(wire);
      }

      // Steel fence posts & angled barbed-wire outriggers spaced every 14m + TOP SECRET warning signs!
      const step = 14;
      const count = Math.floor(runLen / step);
      const inwardSign = isAlongX ? (z < 0 ? 1 : -1) : x < 0 ? 1 : -1;
      for (let k = 0; k <= count; k++) {
        const offset = -runLen / 2 + k * step;
        const px = isAlongX ? x + offset : x;
        const pz = isAlongX ? z : z + offset;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.7, 0.22), fenceSteelMat);
        post.position.set(px, 1.85, pz);
        staticCastersGroup.add(post);

        const outrigger = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.85, 0.12), fenceSteelMat);
        outrigger.position.set(
          px + (isAlongX ? 0 : inwardSign * 0.26),
          3.82,
          pz + (isAlongX ? inwardSign * 0.26 : 0)
        );
        if (isAlongX) outrigger.rotation.x = inwardSign * 0.58;
        else outrigger.rotation.z = -inwardSign * 0.58;
        staticCastersGroup.add(outrigger);

        // Place yellow-and-black "TOP SECRET • AREA 51" warning sign every 3rd post!
        if (topSecretSignMat && k > 0 && k < count && k % 3 === 0) {
          const signMesh = new THREE.Mesh(
            new THREE.BoxGeometry(isAlongX ? 3.8 : 0.16, 1.1, isAlongX ? 0.16 : 3.8),
            isAlongX
              ? [
                  fenceSteelMat,
                  fenceSteelMat,
                  fenceSteelMat,
                  fenceSteelMat,
                  topSecretSignMat,
                  topSecretSignMat,
                ]
              : [
                  topSecretSignMat,
                  topSecretSignMat,
                  fenceSteelMat,
                  fenceSteelMat,
                  fenceSteelMat,
                  fenceSteelMat,
                ]
          );
          signMesh.position.set(
            px + (isAlongX ? 0 : inwardSign * 0.22),
            2.35,
            pz + (isAlongX ? inwardSign * 0.22 : 0)
          );
          signMesh.userData.noMerge = true;
          staticCastersGroup.add(signMesh);
        }
      }

      addStaticBox(world, x, 3.2, z, lenX / 2, 3.2, lenZ / 2);
      return;
    }

    const hedge = new THREE.Mesh(new THREE.BoxGeometry(lenX, 2.4, lenZ), hedgeMat);
    hedge.position.set(x, 1.2, z);
    hedge.castShadow = true;
    hedge.receiveShadow = true;
    staticCastersGroup.add(hedge);

    if (snowTrimMat) {
      const snowTop = new THREE.Mesh(new THREE.BoxGeometry(lenX + 0.14, 0.36, lenZ + 0.14), snowTrimMat);
      snowTop.position.set(x, 2.52, z);
      staticCastersGroup.add(snowTop);
    }

    const rail = new THREE.Mesh(
      new THREE.BoxGeometry(lenX + 0.12, 0.38, lenZ + 0.12),
      postMat
    );
    rail.position.set(x, 0.32, z);
    staticCastersGroup.add(rail);

    addStaticBox(world, x, isAlpine ? 32.5 : 3.2, z, lenX / 2, isAlpine ? 32.5 : 3.2, lenZ / 2);
  };

  addPerimeterEdge(centerX, minZ, spanX + 2.4, 2.4);
  addPerimeterEdge(centerX, maxZ, spanX + 2.4, 2.4);
  addPerimeterEdge(minX, centerZ, 2.4, spanZ + 2.4);
  if (isAlpine) {
    // Tall 65m invisible mountain perimeter walls along North (z = -168), South (z = 128) & East Summit edge (x = 266)!
    addStaticBox(world, 181, 32.5, minZ, 87, 32.5, 1.5);
    addStaticBox(world, 181, 32.5, maxZ, 87, 32.5, 1.5);
    addStaticBox(world, 266, 32.5, centerZ, 1.5, 32.5, spanZ / 2 + 2.4);
  } else if (isBayside) {
    // Invisible deep-water North & South perimeter walls spanning shoreline (x = 111) to deep-sea wall (x = 200)
    addStaticBox(world, 155.5, 2.0, minZ, 44.5, 14.0, 1.2);
    addStaticBox(world, 155.5, 2.0, maxZ, 44.5, 14.0, 1.2);
  } else {
    addPerimeterEdge(maxX, centerZ, 2.4, spanZ + 2.4);
  }

  // Area 51 Perimeter Military Radar Watchtowers guarding the 4 base corners!
  if (isArea51) {
    const outerRadarTowers: Array<[number, number, number]> = [
      [-118, -156, Math.PI * 0.25],
      [118, -156, -Math.PI * 0.25],
      [-118, 114, Math.PI * 0.75],
      [118, 114, -Math.PI * 0.75],
    ];
    for (const [rx, rz, ryaw] of outerRadarTowers) {
      destructibleSpawns.push({
        kind: 'tower',
        towerStyle: 'radar_tower',
        x: rx,
        z: rz,
        yaw: ryaw,
        color: 0xeab308,
      });
    }
  }

  // Outer corner & Civic Blvd verge destructible trees / desert saguaro cacti!
  const outerTrees: [number, number, 'deciduous' | 'pine' | 'jacaranda'][] = [
    [98, 94, 'jacaranda'],
    [108, 82, 'deciduous'],
    [114, -76, 'deciduous'],
    [-114, -76, 'pine'],
    [114, -148, 'pine'],
    [-114, -148, 'jacaranda'],
    [-96, 94, 'deciduous'],
    [-108, 80, 'jacaranda'],
    [75, 98, 'pine'],
    [14, 96, 'deciduous'],
    [-96, -161, 'deciduous'],
    [-10, -161, 'pine'],
    [46, -161, 'deciduous'],
    [96, -161, 'jacaranda'],
  ];
  for (let i = 0; i < outerTrees.length; i++) {
    const [tx, tz, variant] = outerTrees[i];
    // Keep Bayside's golden sandy beach & Alpine's ski mountain base clear of inland forest trees
    if ((isBayside || isAlpine) && tx > 84) continue;
    // Keep clear of Area 51 South-Central Barracks at (14, 97.4) & Hangar 18 north flank (-50..-26, -160)
    if (isArea51 && tx === 14 && tz === 96) continue;
    destructibleSpawns.push({
      kind: 'tree',
      x: tx,
      z: tz,
      yaw: i * 0.9,
      treeVariant: isArea51
        ? 'cactus'
        : isAlpine
          ? 'pine'
          : isBayside
            ? i === 5
              ? 'jacaranda'
              : 'palm'
            : variant,
    });
  }
}

/**
 * Scatters ~425 stylized grass tufts, wildflowers, and garden shrubs (or Nevada desert scrub & rocks)
 * across the park, residential lawns, and civic verges in just 3 InstancedMesh draw calls total.
 */
function createInstancedFoliage(
  scene: THREE.Scene,
  houses: HousePlot[],
  isBayside: boolean,
  isAlpine = false,
  isArea51 = false
): void {
  // Deterministic PRNG for tidy, repeatable landscaping
  let seed = isArea51 ? 20261251 : isAlpine ? 20261226 : isBayside ? 20261225 : 20261224;
  const rand = (): number => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const isClearFoliageSpot = (x: number, z: number): boolean => {
    // Clear of Bayside boardwalk/beach/ocean & Alpine ski base/mountain
    if ((isBayside || isAlpine) && x > 85.0) return false;
    // Clear of Bayside narrow single-lane laneways (z = ±38, x in 6..70)
    if (isBayside && x > 4 && x < 72 && (Math.abs(z - 38) < 5.6 || Math.abs(z + 38) < 5.6)) {
      return false;
    }
    // Clear of all roads & kerbs
    for (const rx of ROAD_X_COORDS) {
      if (Math.abs(x - rx) < 8.4) return false;
    }
    for (const rz of ROAD_Z_COORDS) {
      if (Math.abs(z - rz) < 8.4) return false;
    }
    // Clear of Tip, Council Depot, Depot Lockers, Police Station, Pub/Tavern, School/Gym/Chalet & Hospital/Hotel/Square pull-in bays
    if (x > 25 && x < 76 && z > 80 && z < 114) return false;
    if (x > -71 && x < -24 && z > 80 && z < 114) return false;
    if (x > -54 && x < -22 && z > -100 && z < -78) return false;
    if (x > 22 && x < 54 && z > -100 && z < -78) return false;
    // Clear of Bayside, Alpine & Area 51 NW/NE Civic plaza slabs & Area 51 hangars/crater apron
    if (
      (isBayside || isAlpine || isArea51) &&
      z > -142 &&
      z < -82 &&
      ((x > -70 && x < -6) || (x > 6 && x < 70))
    ) {
      return false;
    }
    if (isArea51) {
      // Clear of NW Testing Crater concrete apron & observation bunker
      if (x > -44 && x < -6 && z > -44 && z < -6) return false;
      if (x > -55 && x < -41 && z > -60 && z < -48) return false;
      // Clear of all 4 Drive-Through Aircraft Hangars
      if (x > -52 && x < -24 && z > -162 && z < -134) return false; // Hangar 18
      if (x > -90 && x < -62 && z > -52 && z < -24) return false; // Hangar 51
      if (x > 62 && x < 90 && z > -126 && z < -98) return false; // Hangar 23
      if (x > 24 && x < 52 && z > -14 && z < 14) return false; // Hangar 09
    }
    // Clear of NW Park duck pond / Bayside lagoon boardwalk, picnic decks & central plaza
    if (Math.hypot(x + 22, z + 21) < 9.5) return false;
    if (Math.hypot(x + 38, z + 38) < 9.8) return false;
    if (isBayside) {
      if (x > -34 && x < -11 && z > -31.5 && z < -11.5) return false; // Lagoon & marina boardwalk
      if (Math.hypot(x + 53, z + 52) < 6.4) return false; // NW sandstone picnic deck
      if (Math.hypot(x + 53, z + 23) < 6.4) return false; // SW sandstone picnic deck
      // Clear of Central Ave corner shade pergolas
      if (
        x > 7.5 &&
        x < 15.5 &&
        (Math.abs(z + 11.5) < 4.2 ||
          Math.abs(z - 11.5) < 4.2 ||
          Math.abs(z + 64.5) < 4.2 ||
          Math.abs(z - 64.5) < 4.2)
      ) {
        return false;
      }
    }
    if (x > -70 && x < -6 && z > -70 && z < -6) {
      if (Math.abs(x + 38) < 2.8 || Math.abs(z + 38) < 2.8) return false;
    }
    // Clear of SW Corner Shop plaza concrete
    if (x > -70 && x < -6 && z > 6 && z < 70) return false;
    // Clear of house footprints & driveways
    for (let i = 0; i < houses.length; i++) {
      const h = houses[i];
      if (Math.hypot(x - h.housePos.x, z - h.housePos.z) < 7.2) return false;
      if (Math.hypot(x - h.drivewayPos.x, z - h.drivewayPos.z) < 4.4) return false;
    }
    return true;
  };

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // --- 1. Grass Tufts (220 instances, 1 draw call) ---
  const tuftGeo = new THREE.ConeGeometry(0.18, 0.42, 4);
  tuftGeo.translate(0, 0.21, 0);
  const tuftMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.0,
    flatShading: true,
  });
  const grassPositions: Array<[number, number, number]> = [];

  // Scatter around NW Park & residential lawns
  for (let attempt = 0; attempt < 900 && grassPositions.length < 220; attempt++) {
    let x = 0;
    let z = 0;
    if (grassPositions.length < 95) {
      // NW Sunny Park
      x = -67 + rand() * 58;
      z = -67 + rand() * 58;
    } else {
      // Around random house lawns & verges
      const h = houses[(rand() * houses.length) | 0];
      const offL = 2.4 + rand() * 8.5;
      const offT = (rand() - 0.5) * 12.0;
      x = h.kerbPos.x + h.lotNormal.x * offL + h.streetTangent.x * offT;
      z = h.kerbPos.z + h.lotNormal.z * offL + h.streetTangent.z * offT;
    }
    if (!isClearFoliageSpot(x, z)) continue;
    grassPositions.push([x, z, 0.7 + rand() * 0.8]);
  }

  const grassInst = new THREE.InstancedMesh(tuftGeo, tuftMat, grassPositions.length);
  grassInst.castShadow = false;
  grassInst.receiveShadow = true;
  const grassPalette = isArea51
    ? [0x8b8352, 0x9e8c5c, 0x767549, 0xa88656, 0x6b6f47]
    : isAlpine
      ? [0xf8fafc, 0xeef6ff, 0xe0f2fe, 0xdbeafe, 0xf1f5f9]
      : isBayside
        ? [0x74bf56, 0x8fc96e, 0x9ad177, 0x80c462, 0xa8db82]
        : [0x4ea83b, 0x5ec248, 0x76d156, 0x459436, 0x86d964];
  for (let i = 0; i < grassPositions.length; i++) {
    const [x, z, sc] = grassPositions[i];
    dummy.position.set(x, 0.01, z);
    dummy.rotation.set((rand() - 0.5) * 0.2, rand() * Math.PI * 2, (rand() - 0.5) * 0.2);
    dummy.scale.set(sc * 1.15, sc, sc * 1.15);
    dummy.updateMatrix();
    grassInst.setMatrixAt(i, dummy.matrix);
    color.setHex(grassPalette[(rand() * grassPalette.length) | 0]);
    grassInst.setColorAt(i, color);
  }
  grassInst.instanceMatrix.needsUpdate = true;
  if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
  grassInst.matrixAutoUpdate = false;
  scene.add(grassInst);

  // --- 2. Wildflowers (130 instances, 1 draw call) ---
  const flowerGeo = new THREE.DodecahedronGeometry(0.16, 0);
  flowerGeo.translate(0, 0.22, 0);
  const flowerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.0,
    flatShading: true,
  });
  const flowerPositions: Array<[number, number, number]> = [];
  for (let attempt = 0; attempt < 700 && flowerPositions.length < 130; attempt++) {
    let x = 0;
    let z = 0;
    if (flowerPositions.length < 65) {
      // Cluster prettily near the park & pond border
      const angle = rand() * Math.PI * 2;
      const dist = 9.8 + rand() * 14.0;
      x = -22 + Math.cos(angle) * dist;
      z = -21 + Math.sin(angle) * dist;
      if (x < -68 || x > -8 || z < -68 || z > -8) continue;
    } else {
      const h = houses[(rand() * houses.length) | 0];
      const offL = 3.0 + rand() * 7.8;
      const offT = (rand() - 0.5) * 11.0;
      x = h.kerbPos.x + h.lotNormal.x * offL + h.streetTangent.x * offT;
      z = h.kerbPos.z + h.lotNormal.z * offL + h.streetTangent.z * offT;
    }
    if (!isClearFoliageSpot(x, z)) continue;
    flowerPositions.push([x, z, 0.75 + rand() * 0.65]);
  }

  const flowerInst = new THREE.InstancedMesh(flowerGeo, flowerMat, flowerPositions.length);
  flowerInst.castShadow = false;
  flowerInst.receiveShadow = true;
  const flowerPalette = isArea51
    ? [0xb55a3c, 0xc97b4b, 0x9e5438, 0xd49a6a, 0x8c684a]
    : isAlpine
      ? [0xe0f2fe, 0xbae6fd, 0xffffff, 0xf8fafc, 0xcffafe]
      : isBayside
        ? [0xfff8dc, 0xffd166, 0xff8570, 0x72efdd, 0xffb703, 0xffffff]
        : [0xfff8dc, 0xffd93d, 0xff8fab, 0xc77dff, 0xffb703, 0xffffff];
  for (let i = 0; i < flowerPositions.length; i++) {
    const [x, z, sc] = flowerPositions[i];
    dummy.position.set(x, 0.02, z);
    dummy.rotation.set(rand() * 0.4, rand() * Math.PI * 2, rand() * 0.4);
    dummy.scale.set(sc * 1.15, sc * 0.8, sc * 1.15);
    dummy.updateMatrix();
    flowerInst.setMatrixAt(i, dummy.matrix);
    color.setHex(flowerPalette[(rand() * flowerPalette.length) | 0]);
    flowerInst.setColorAt(i, color);
  }
  flowerInst.instanceMatrix.needsUpdate = true;
  if (flowerInst.instanceColor) flowerInst.instanceColor.needsUpdate = true;
  flowerInst.matrixAutoUpdate = false;
  scene.add(flowerInst);

  // --- 3. Chunky Low-Poly Garden Shrubs (75 instances, 1 draw call) ---
  const shrubGeo = new THREE.DodecahedronGeometry(0.62, 0);
  shrubGeo.translate(0, 0.36, 0);
  const shrubMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: getTreeFoliageTexture(2, 2),
    roughness: 0.88,
    metalness: 0.0,
    flatShading: true,
  });
  const shrubPositions: Array<[number, number, number]> = [];
  // Tuck paired garden shrubs neatly beside each house front corner
  for (let i = 0; i < houses.length && shrubPositions.length < 50; i++) {
    const h = houses[i];
    for (const side of [-5.2, 5.2]) {
      const sx = h.kerbPos.x + h.lotNormal.x * 10.6 + h.streetTangent.x * side;
      const sz = h.kerbPos.z + h.lotNormal.z * 10.6 + h.streetTangent.z * side;
      if (isClearFoliageSpot(sx, sz)) {
        shrubPositions.push([sx, sz, 0.85 + rand() * 0.55]);
      }
    }
  }
  // Fill remaining shrubs around NW Park paths & School/Hospital lawns
  for (let attempt = 0; attempt < 300 && shrubPositions.length < 75; attempt++) {
    const x = -66 + rand() * 56;
    const z = -66 + rand() * 56;
    if (!isClearFoliageSpot(x, z)) continue;
    shrubPositions.push([x, z, 0.9 + rand() * 0.7]);
  }

  const shrubInst = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubPositions.length);
  shrubInst.castShadow = false;
  shrubInst.receiveShadow = true;
  const shrubPalette = isArea51
    ? [0x6e754a, 0x837b4f, 0x5c6642, 0x997c52, 0x756c4b]
    : isAlpine
      ? [0x1e5e3b, 0x246b42, 0x2d6a4f, 0x3b7a57, 0xdbeafe]
      : [0x3c8f40, 0x4ca64c, 0x2f7a38, 0x5eb852, 0x439649];
  for (let i = 0; i < shrubPositions.length; i++) {
    const [x, z, sc] = shrubPositions[i];
    dummy.position.set(x, 0.02, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(sc * 1.25, sc * 0.88, sc * 1.15);
    dummy.updateMatrix();
    shrubInst.setMatrixAt(i, dummy.matrix);
    color.setHex(shrubPalette[(rand() * shrubPalette.length) | 0]);
    shrubInst.setColorAt(i, color);
  }
  shrubInst.instanceMatrix.needsUpdate = true;
  if (shrubInst.instanceColor) shrubInst.instanceColor.needsUpdate = true;
  shrubInst.matrixAutoUpdate = false;
  scene.add(shrubInst);
}

/**
 * Builds a clean standalone neighborhood Drinking Establishment (`kind: 'bar'`) on the open
 * South-West civic lot along South St (`center = (-62, 0, 96)`, facing North `-Z`, ZERO overlap!):
 * - Sunnyvale: "The Rusty Bin Pub" (cozy corner brick pub, barrel terrace, glowing amber pub sign)
 * - Mt. Snowy Alpine: "Alpine Snow-Bunny Tavern" (warm log-timber chalet tavern, snow gable roof, neon mug sign)
 */
function createNeighborhoodPub(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  variant: 'sunnyvale' | 'alpine'
): BuildingDoorway {
  const isAlpinePub = variant === 'alpine';
  const pubX = -62;
  const pubZ = 96;
  const pubGround = new THREE.Group();
  const pubCasters = new THREE.Group();

  // Paved forecourt & beer-garden terrace joining South St cleanly (x = -70..-54, z = 82..102)
  const patioMat = flatMat(isAlpinePub ? 0xdbe6f0 : 0x7a7672, 0.9);
  const patioSlab = new THREE.Mesh(new THREE.BoxGeometry(15.6, 0.05, 19.6), patioMat);
  patioSlab.position.set(pubX, 0.02, 92.2);
  patioSlab.receiveShadow = true;
  pubGround.add(patioSlab);

  const pub = new THREE.Group();
  pub.position.set(pubX, 0, pubZ);

  const wallMat = isAlpinePub
    ? flatMat(0x6b4423, 0.88, 0.02, {
        map: getHouseWallTexture('timber_log', 3, 1.5) ?? undefined,
      })
    : flatMat(0xa64b3a, 0.88, 0.04, {
        map: getHouseWallTexture('brick', 3, 1.5) ?? undefined,
      });
  const trimMat = flatMat(isAlpinePub ? 0x3e2723 : 0x2d241e, 0.82);
  const stoneMat = flatMat(0x64748b, 0.9);
  const roofMat = flatMat(isAlpinePub ? 0x7f1d1d : 0x374151, 0.84, 0.08, {
    map: getRoofTexture('shingle', 4, 2) ?? undefined,
  });
  const snowMat = flatMat(0xf8fafc, 0.8);
  const amberGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfde047,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.15,
    roughness: 0.25,
    flatShading: true,
  });
  const neonMugMat = new THREE.MeshStandardMaterial({
    color: isAlpinePub ? 0x38bdf8 : 0xfacc15,
    emissive: isAlpinePub ? 0x0ea5e9 : 0xf59e0b,
    emissiveIntensity: 1.25,
    roughness: 0.25,
    flatShading: true,
  });

  // Main Pub / Tavern Body (12.6m wide x 5.2m tall x 9.0m deep -> front wall at z = 91.5)
  const body = new THREE.Mesh(new THREE.BoxGeometry(12.6, 5.2, 9.0), wallMat);
  body.position.y = 2.6;
  body.castShadow = true;
  body.receiveShadow = true;
  pub.add(body);

  // Stone lower dado plinth & timber corner pilasters
  const dado = new THREE.Mesh(new THREE.BoxGeometry(12.84, 1.35, 9.24), stoneMat);
  dado.position.y = 0.68;
  pub.add(dado);

  for (const cx of [-6.32, 6.32]) {
    for (const cz of [-4.52, 4.52]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.36, 5.3, 0.36), trimMat);
      post.position.set(cx, 2.65, cz);
      pub.add(post);
    }
  }

  // Pitched Gable Roof (+ thick Alpine snow cap & rustic chimney!)
  const roofHalfW = 7.1;
  const roofRise = isAlpinePub ? 3.2 : 2.3;
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-roofHalfW, 0);
  roofShape.lineTo(roofHalfW, 0);
  roofShape.lineTo(0, roofRise);
  roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: 10.2, bevelEnabled: false });
  roofGeo.translate(0, 0, -5.1);
  const roofMesh = new THREE.Mesh(roofGeo, roofMat);
  roofMesh.position.y = 5.18;
  roofMesh.castShadow = true;
  roofMesh.receiveShadow = true;
  pub.add(roofMesh);

  if (isAlpinePub) {
    const slopeLen = Math.hypot(roofHalfW, roofRise);
    const slopeAng = Math.atan2(roofRise, roofHalfW);
    for (const side of [-1, 1]) {
      const snowSlab = new THREE.Mesh(new THREE.BoxGeometry(slopeLen + 0.3, 0.32, 10.35), snowMat);
      snowSlab.position.set(side * (roofHalfW * 0.5), 5.34 + roofRise * 0.5, 0);
      snowSlab.rotation.z = -side * slopeAng;
      snowSlab.castShadow = true;
      pub.add(snowSlab);
    }
  }

  // Cozy Stone Fireplace Chimney on East roof flank
  const chimney = new THREE.Mesh(new THREE.BoxGeometry(1.4, 3.6, 1.4), stoneMat);
  chimney.position.set(4.2, 6.8, 1.6);
  chimney.castShadow = true;
  pub.add(chimney);

  // North Front Entrance Portico, Double Timber Door & Glowing Amber Pub Windows (facing South St -Z!)
  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.75, 0.28), trimMat);
  doorFrame.position.set(0, 1.38, -4.54);
  const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(1.85, 2.45, 0.32), flatMat(0x5c341f, 0.78));
  doorLeaf.position.set(0, 1.25, -4.56);
  const doorCanopy = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.28, 1.9), trimMat);
  doorCanopy.position.set(0, 3.1, -5.35);
  doorCanopy.castShadow = true;
  pub.add(doorFrame, doorLeaf, doorCanopy);
  if (isAlpinePub) {
    const canopySnow = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.18, 1.98), snowMat);
    canopySnow.position.set(0, 3.3, -5.35);
    pub.add(canopySnow);
  }

  for (const wx of [-3.9, 3.9]) {
    const winFrame = new THREE.Mesh(new THREE.BoxGeometry(3.1, 1.85, 0.22), trimMat);
    winFrame.position.set(wx, 2.35, -4.52);
    const winGlass = new THREE.Mesh(new THREE.BoxGeometry(2.75, 1.5, 0.26), amberGlowMat);
    winGlass.position.set(wx, 2.35, -4.55);
    pub.add(winFrame, winGlass);
  }

  // Glowing Neon Pub Signboard facing North (-Z)
  const signTex = isAlpinePub
    ? createAlpineSignTexture(
        'ALPINE SNOW-BUNNY TAVERN',
        'HOT TODDIES • APRES-SKI • COLD DRAUGHTS',
        '#3b1818',
        '#fde047',
        '#f8fafc',
        768,
        160
      )
    : createCoastalSignTexture(
        'THE RUSTY BIN PUB',
        'COLD PINTS • PUB GRUB • LOCAL BANTER',
        '#2b1810',
        '#facc15',
        '#fef08a'
      );
  const signFace = new THREE.MeshStandardMaterial({
    map: signTex,
    roughness: 0.36,
    emissive: 0x3a2408,
    emissiveIntensity: 0.38,
    flatShading: true,
  });
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(11.4, 1.75, 0.34), [
    trimMat,
    trimMat,
    trimMat,
    trimMat,
    signFace,
    signFace,
  ]);
  signBoard.position.set(0, 4.45, -4.74);
  signBoard.castShadow = false;
  pub.add(signBoard);

  // Glowing Neon Mug Icon mounted beside the signboard!
  const mugBody = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.38, 0.85, 8), neonMugMat);
  mugBody.position.set(-5.6, 4.45, -4.85);
  const mugFoam = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), snowMat);
  mugFoam.position.set(-5.6, 4.92, -4.85);
  pub.add(mugBody, mugFoam);

  // Outdoor Oak Barrel Tables neatly flanking the front patio (clear of doorway!)
  const barrelMat = flatMat(0x7c4a26, 0.88);
  for (const bx of [-4.6, 4.6]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.44, 0.96, 8), barrelMat);
    barrel.position.set(bx, 0.48, -6.2);
    barrel.castShadow = true;
    pub.add(barrel);
  }

  pubCasters.add(pub);
  addStaticBox(world, pubX, 2.8, pubZ, 6.4, 2.8, 4.6);

  staticGroundGroup.add(pubGround);
  staticCastersGroup.add(pubCasters);

  return {
    id: isAlpinePub ? 'alpine_bar' : 'sunnyvale_bar',
    kind: 'bar',
    label: isAlpinePub ? 'Alpine Snow-Bunny Tavern' : 'The Rusty Bin Pub',
    entryPos: new THREE.Vector3(pubX, 0, pubZ - 6.0),
    exitYaw: Math.PI,
    seed: isAlpinePub ? 3931 : 1931,
  };
}

/**
 * Builds a compact, recognizable contextual Outdoor Outfit Change Room / Locker Booth:
 * - Solid rear locker housing with physics collider (open front standing mat at exact `pos`!)
 * - Colorful striped projecting canopy awning + crisp "CHANGE ROOM • OUTFITS" sign header
 */
function createOutfitChangeRoomBooth(
  staticGroundGroup: THREE.Group,
  staticCastersGroup: THREE.Group,
  world: CANNON.World,
  opts: {
    id: string;
    label: string;
    signTitle: string;
    pos: THREE.Vector3;
    facingYaw: number;
    accentColor: number;
    accentHex: string;
    isAlpine?: boolean;
  }
): OutfitChangeRoomInfo {
  const { id, label, signTitle, pos, facingYaw, accentColor, accentHex, isAlpine } = opts;
  const dirX = Math.sin(facingYaw);
  const dirZ = Math.cos(facingYaw);
  const backX = pos.x - dirX * 1.45;
  const backZ = pos.z - dirZ * 1.45;

  const booth = new THREE.Group();
  booth.position.set(backX, pos.y, backZ);
  booth.rotation.y = facingYaw;

  const housingMat = flatMat(isAlpine ? 0x5c3d2e : 0x334155, 0.78, 0.16);
  const lockerMat = flatMat(0x475569, 0.65, 0.32);
  const accentMat = flatMat(accentColor, 0.52, 0.14);
  const whiteMat = flatMat(0xf8fafc, 0.78, 0.05);

  // Rear locker booth housing (2.8m wide x 2.7m tall x 1.35m deep)
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.8, 2.7, 1.35), housingMat);
  body.position.set(0, 1.35, 0);
  body.castShadow = true;
  body.receiveShadow = true;
  booth.add(body);

  // Three individual locker doors along front face (+Z)
  for (const lx of [-0.82, 0, 0.82]) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.72, 2.15, 0.1), lockerMat);
    door.position.set(lx, 1.15, 0.7);
    const louver = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.18, 0.12), accentMat);
    louver.position.set(lx, 1.95, 0.71);
    booth.add(door, louver);
  }

  // Striped canopy awning projecting over the open standing mat
  for (let s = 0; s < 5; s++) {
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.14, 1.55),
      s % 2 === 0 ? accentMat : whiteMat
    );
    strip.position.set(-1.12 + s * 0.56, 2.68, 1.25);
    strip.rotation.x = 0.22;
    strip.castShadow = true;
    booth.add(strip);
  }

  if (isAlpine) {
    const roofSnow = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.22, 1.5), whiteMat);
    roofSnow.position.set(0, 2.8, 0);
    booth.add(roofSnow);
  }

  // Crisp illuminated sign header
  const signTex = createCoastalSignTexture(
    signTitle,
    'OUTFITS • CHANGE ROOM',
    '#0f172a',
    accentHex,
    '#f8fafc'
  );
  const signFace = new THREE.MeshStandardMaterial({
    map: signTex,
    roughness: 0.4,
    emissive: 0x0b1724,
    emissiveIntensity: 0.35,
    flatShading: true,
  });
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.72, 0.18), [
    housingMat,
    housingMat,
    housingMat,
    housingMat,
    signFace,
    signFace,
  ]);
  signBoard.position.set(0, 3.12, 0.62);
  signBoard.castShadow = false;
  booth.add(signBoard);

  staticCastersGroup.add(booth);

  // Open front standing mat at exact `pos`
  const padMesh = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 0.045, 1.25),
    new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 0.32,
      roughness: 0.55,
      flatShading: true,
    })
  );
  padMesh.position.set(pos.x, pos.y + 0.032, pos.z);
  padMesh.rotation.y = facingYaw;
  padMesh.receiveShadow = true;
  staticGroundGroup.add(padMesh);

  // Solid static collider strictly on rear locker housing (leaving front mat completely open!)
  const isEastWest = Math.abs(dirX) > Math.abs(dirZ);
  addStaticBox(
    world,
    backX,
    pos.y + 1.35,
    backZ,
    isEastWest ? 0.72 : 1.45,
    1.35,
    isEastWest ? 1.45 : 0.72
  );

  return { id, label, pos: pos.clone() };
}

export function createSuburb(
  scene: THREE.Scene,
  world: CANNON.World,
  groundMaterial: CANNON.Material,
  neighborhoodId: NeighborhoodId = 'sunnyvale'
): SuburbLayout {
  if (neighborhoodId === 'area51') {
    return createArea51World(scene, world, groundMaterial);
  }
  const isBayside = neighborhoodId === 'bayside';
  const isAlpine = neighborhoodId === 'alpine';
  const isArea51 = (neighborhoodId as NeighborhoodId) === 'area51';
  const neighborhoodName = isArea51
    ? 'Sector 51 Secret Base'
    : isBayside
      ? 'Bayside Heights'
      : isAlpine
        ? 'Mt. Snowy Alpine Resort'
        : 'Sunnyvale Suburbs';
  const staticGroundGroup = new THREE.Group();
  const staticCastersGroup = new THREE.Group();

  // Exact terrain elevation lookup (0 everywhere in Sunnyvale/Bayside; drivable +42m ski mountain + smooth snow jump kickers in Alpine!)
  const alpineKickerSpecs: ReadonlyArray<readonly [number, number]> = [
    [196, -34],
    [164, 18],
    [136, -28],
    [122, 32],
  ];
  const getBaseSlopeHeight = (x: number): number => {
    if (!isAlpine) return 0;
    if (x <= 96) return 0;
    if (x >= 228) return 42.0;
    return ((x - 96) / 132) * 42.0;
  };
  const getTerrainHeightAt = (x: number, z: number): number => {
    if (!isAlpine) return 0;
    const baseY = getBaseSlopeHeight(x);
    if (x < 112 || x > 208) return baseY;
    const halfW = 4.7;
    const edgeBevel = 0.7;
    for (let i = 0; i < alpineKickerSpecs.length; i++) {
      const [kx, kz] = alpineKickerSpecs[i];
      const dz = Math.abs(z - kz);
      if (dz > halfW + edgeBevel) continue;
      const xIn = kx + 7.2;
      const xMid = kx + 1.8;
      const xLip = kx - 4.0;
      const xFoot = kx - 6.2;
      if (x < xFoot || x > xIn) continue;

      const yMid = getBaseSlopeHeight(xMid) + 0.55;
      const yLip = getBaseSlopeHeight(xLip) + 1.85;

      let targetY = baseY;
      if (x >= xMid) {
        const t = (xIn - x) / (xIn - xMid);
        targetY = getBaseSlopeHeight(xIn) + (yMid - getBaseSlopeHeight(xIn)) * Math.max(0, Math.min(1, t));
      } else if (x >= xLip) {
        const t = (xMid - x) / (xMid - xLip);
        targetY = yMid + (yLip - yMid) * Math.max(0, Math.min(1, t));
      } else {
        // Smooth compacted snow front face matching visual kicker mound
        const t = (x - xFoot) / (xLip - xFoot);
        targetY = getBaseSlopeHeight(xFoot) + (yLip - getBaseSlopeHeight(xFoot)) * Math.max(0, Math.min(1, t));
      }

      const zBlend = dz <= halfW ? 1 : Math.max(0, 1 - (dz - halfW) / edgeBevel);
      return baseY + (targetY - baseY) * zBlend;
    }
    return baseY;
  };

  // 1. Physics ground:
  // - Sunnyvale: infinite flat plane at y = 0
  // - Bayside: flat land box (x in [-220, 112], top at y=0) + sloped ocean floor ramp (x=112..164, y=0..-5.4)
  //   + deep ocean seabed flat box (x=163.5..225, top at y=-5.4) so vehicles genuinely drive into the sea!
  // - Alpine: flat village snow ground box (x in [-220, 96], top at y=0) + sloped ski mountain ramp
  //   (x=96..228, y=0..+42.0, tilted +atan2(42, 132) around +Z) + flat Summit Plateau box (x in [227.5, 276], top at y=+42.0)!
  if (isBayside) {
    // Flat Land Box: x in [-220, 112], z in [-260, 260], top surface exactly at y = 0
    const landBoxBody = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(166, 5, 260)),
      position: new CANNON.Vec3(-54, -5, 0),
      collisionFilterGroup: COLLISION_GROUPS.GROUND,
      collisionFilterMask: -1,
    });
    world.addBody(landBoxBody);

    // Sloped Ocean Floor Ramp Box: (x = 112, y = 0) -> (x = 164, y = -5.4)
    const slopeDx = 164 - 112; // 52
    const slopeDy = -5.4;
    const slopeLen = Math.hypot(slopeDx, slopeDy);
    const slopeTheta = Math.atan2(slopeDy, slopeDx);
    const rampHalfY = 2.0;
    const normalX = -Math.sin(slopeTheta);
    const normalY = Math.cos(slopeTheta);
    const rampBody = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(slopeLen / 2, rampHalfY, 260)),
      position: new CANNON.Vec3(
        138 - normalX * rampHalfY,
        -2.7 - normalY * rampHalfY,
        0
      ),
      collisionFilterGroup: COLLISION_GROUPS.GROUND,
      collisionFilterMask: -1,
    });
    rampBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), slopeTheta);
    world.addBody(rampBody);

    // Deep Ocean Seabed Flat Box: x in [163.5, 225], z in [-260, 260], top surface at y = -5.4
    const deepSeabedBody = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(30.75, 5, 260)),
      position: new CANNON.Vec3(194.25, -10.4, 0),
      collisionFilterGroup: COLLISION_GROUPS.GROUND,
      collisionFilterMask: -1,
    });
    world.addBody(deepSeabedBody);
  } else if (isAlpine) {
    // 1a. Flat Village Snow Ground Box: x in [-220, 96], z in [-260, 260], top surface exactly at y = 0
    const villageBoxBody = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(158, 5, 260)),
      position: new CANNON.Vec3(-62, -5, 0),
      collisionFilterGroup: COLLISION_GROUPS.GROUND,
      collisionFilterMask: -1,
    });
    world.addBody(villageBoxBody);

    // 1b. Sloped Ski Mountain Ramp Box: rises cleanly from (x = 96, y = 0) to (x = 228, y = +42.0)
    // Right-handed +theta rotation around +Z tilts +X end UPWARD (+Y): (dx, 0) -> (dx*cos(a), +dx*sin(a))!
    const slopeDx = 228 - 96; // 132
    const slopeDy = 42.0;
    const slopeLen = Math.hypot(slopeDx, slopeDy);
    const slopeTheta = Math.atan2(slopeDy, slopeDx); // +17.65°
    const rampHalfY = 3.0;
    const normalX = -Math.sin(slopeTheta);
    const normalY = Math.cos(slopeTheta);
    const mountainRampBody = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(slopeLen / 2, rampHalfY, 260)),
      position: new CANNON.Vec3(
        162 - normalX * rampHalfY,
        21.0 - normalY * rampHalfY,
        0
      ),
      collisionFilterGroup: COLLISION_GROUPS.GROUND,
      collisionFilterMask: -1,
    });
    mountainRampBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 0, 1), slopeTheta);
    world.addBody(mountainRampBody);

    // 1c. Flat Summit Plateau Box: x in [227.5, 276], z in [-260, 260], top surface at y = +42.0
    const summitPlateauBody = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
      shape: new CANNON.Box(new CANNON.Vec3(24.25, 5, 260)),
      position: new CANNON.Vec3(251.75, 37.0, 0),
      collisionFilterGroup: COLLISION_GROUPS.GROUND,
      collisionFilterMask: -1,
    });
    world.addBody(summitPlateauBody);
  } else {
    const groundBody = new CANNON.Body({
      mass: 0,
      material: groundMaterial,
      shape: new CANNON.Plane(),
      collisionFilterGroup: COLLISION_GROUPS.GROUND,
      collisionFilterMask: -1,
    });
    groundBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    world.addBody(groundBody);
  }

  // 2. Vast ground mesh:
  // - Sunnyvale: mowed grass lawn
  // - Bayside: coastal resort turf terminating cleanly at x = 94 (sandy beach)
  // - Alpine: crisp snow-blanketed village ground (0xeef6ff) terminating cleanly at x = 96 (ski mountain slope!)
  // - Area 51: warm red-sand/ochre baked-clay cracked Nevada desert hardpan!
  const worldDesertTex = isArea51 ? getDesertHardpanTexture(36, 36) : null;
  const worldGrassTex =
    isAlpine || isArea51 ? null : getLawnGrassTexture(isBayside ? 28 : 44, 44);
  const grassMesh = new THREE.Mesh(
    isAlpine
      ? new THREE.PlaneGeometry(456, 720)
      : isBayside
        ? new THREE.PlaneGeometry(454, 720)
        : new THREE.PlaneGeometry(720, 720),
    isArea51
      ? worldDesertTex
        ? new THREE.MeshStandardMaterial({
            color: 0xffffff,
            map: worldDesertTex,
            roughness: 0.95,
            metalness: 0.02,
          })
        : flatMat(0xc88754, 0.95)
      : isAlpine
        ? flatMat(0xeef6ff, 0.88)
        : worldGrassTex
          ? new THREE.MeshStandardMaterial({
              color: isBayside ? 0xfff2c6 : 0xffffff,
              map: worldGrassTex,
              emissive: isBayside ? 0x2d4116 : 0x000000,
              emissiveIntensity: isBayside ? 0.34 : 0,
              roughness: 0.93,
              metalness: 0.02,
            })
          : flatMat(isBayside ? 0x8fc96e : 0x7ed363, 0.94)
  );
  grassMesh.rotation.x = -Math.PI / 2;
  grassMesh.position.set(isAlpine ? -132 : isBayside ? -133 : 0, -0.02, 0);
  grassMesh.receiveShadow = true;
  grassMesh.userData.noMerge = true;
  staticGroundGroup.add(grassMesh);

  // 3. 2x3 Road Grid + Civic Blvd (+ Bayside narrow single-lane laneways / Alpine frosted winter roads / Area 51 military concrete & runway markings)
  const { roadNodes, roadSegments } = createRoadGrid(
    staticGroundGroup,
    staticCastersGroup,
    isBayside,
    isAlpine,
    isArea51
  );

  const destructibleSpawns: DestructibleSpawn[] = [];
  const parkedCarSpawns: ParkedCarSpawn[] = [];

  // 4. Distinct Inner Neighborhood Blocks & North Civic Facilities
  // NW Block: Sunny Suburban Park / Bayside Palm Lagoon / Alpine Winter Park / Area 51 Radioactive Testing Crater
  createSunnyParkBlock(
    staticGroundGroup,
    staticCastersGroup,
    world,
    destructibleSpawns,
    isBayside,
    isAlpine,
    isArea51
  );
  // SW Block: Corner Shops / Servo (Bayside Surf & Fuel / Snowy Peak Fuel / Area 51 PX & Fuel Depot) / Plaza
  const servoZone = createCornerShopPlazaBlock(
    staticGroundGroup,
    staticCastersGroup,
    world,
    destructibleSpawns,
    isBayside,
    isAlpine,
    isArea51
  );
  // NW Park Duck Pond water ellipse zone (frozen solid in Alpine, dry Radioactive Crater in Area 51!)
  const pondZone: PondZoneInfo = {
    center: new THREE.Vector3(-22, 0, -21),
    radiusX: 7.8,
    radiusZ: 6.0,
    waterLevel: 0.16,
  };
  // North Civic District:
  // - Sunnyvale: Primary School (NW) + General Hospital (NE)
  // - Bayside:   Bayside Muscle Gym + Apartments (NW) + Bayside Grand Hotel + Apartment (NE)
  // - Alpine:    Village Hot Choc Chalet (NW) + Mt. Snowy Winter Village Square (NE) (NO School/Hospital!)
  // - Area 51:   Secret UFO Launch Pad (NW) + Bio-Lab Containment Bunker (NE) (NO School/Hospital!)
  const hasSchool = !isBayside && !isAlpine && !isArea51;
  const hasHospital = !isBayside && !isAlpine && !isArea51;
  let schoolZone: TipZoneInfo;
  let hospitalZone: TipZoneInfo;
  const baysideTaxiZones: TaxiZoneInfo[] = [];
  let chaletShuttleZone: TipZoneInfo | undefined;
  let launchPadZone: TipZoneInfo | undefined;
  let containmentZone: TipZoneInfo | undefined;

  if (isArea51) {
    schoolZone = { center: new THREE.Vector3(0, 0, -999), radius: 0 };
    hospitalZone = { center: new THREE.Vector3(0, 0, -999), radius: 0 };
    launchPadZone = createArea51LaunchPadBlock(
      staticGroundGroup,
      staticCastersGroup,
      world,
      destructibleSpawns
    );
    containmentZone = createArea51ContainmentBlock(
      staticGroundGroup,
      staticCastersGroup,
      world,
      destructibleSpawns
    );
  } else if (isBayside) {
    schoolZone = { center: new THREE.Vector3(0, 0, -999), radius: 0 };
    hospitalZone = { center: new THREE.Vector3(0, 0, -999), radius: 0 };
    const gymZone = createBaysideGymBlock(
      staticGroundGroup,
      staticCastersGroup,
      world,
      destructibleSpawns
    );
    const hotelZone = createBaysideHotelBlock(
      staticGroundGroup,
      staticCastersGroup,
      world,
      destructibleSpawns
    );
    baysideTaxiZones.push(hotelZone, gymZone);
  } else if (isAlpine) {
    schoolZone = { center: new THREE.Vector3(0, 0, -999), radius: 0 };
    hospitalZone = { center: new THREE.Vector3(0, 0, -999), radius: 0 };
    chaletShuttleZone = createAlpineHotChocChaletBlock(
      staticGroundGroup,
      staticCastersGroup,
      world,
      destructibleSpawns
    );
    createAlpineVillageSquareBlock(
      staticGroundGroup,
      staticCastersGroup,
      world,
      destructibleSpawns
    );
  } else {
    schoolZone = createSchoolCampusBlock(
      staticGroundGroup,
      staticCastersGroup,
      world,
      destructibleSpawns,
      false
    );
    hospitalZone = createHospitalCampusBlock(
      staticGroundGroup,
      staticCastersGroup,
      world,
      destructibleSpawns,
      false
    );
  }

  // Lush shared backyard greenbelts (crisp snowfields in Alpine, desert hardpan in Area 51!) for NE & SE Residential Blocks
  const blockDesertTex = isArea51 ? getDesertHardpanTexture(4.5, 4.5) : null;
  const blockGrassTex = isAlpine || isArea51 ? null : getLawnGrassTexture(4.5, 4.5);
  const residentialGrassMat = isArea51
    ? blockDesertTex
      ? new THREE.MeshStandardMaterial({
          color: 0xf7dfbe,
          map: blockDesertTex,
          roughness: 0.94,
          metalness: 0.02,
        })
      : flatMat(0xc58654, 0.94)
    : isAlpine
      ? flatMat(0xf1f5f9, 0.88)
      : blockGrassTex
        ? new THREE.MeshStandardMaterial({
            color: isBayside ? 0xfff5cc : 0xf4fff0,
            map: blockGrassTex,
            emissive: isBayside ? 0x2b3f15 : 0x000000,
            emissiveIntensity: isBayside ? 0.3 : 0,
            roughness: 0.92,
            metalness: 0.02,
          })
        : flatMat(isBayside ? 0x9ad177 : 0x72cc58, 0.93);
  for (const [bx, bz] of [
    [38, -38],
    [38, 38],
  ] as [number, number][]) {
    if (isBayside) {
      // Split north & south strips flanking the 7.2m laneway + tight kerbs (bz ± 4.6)
      for (const side of [-1, 1]) {
        const subLawn = new THREE.Mesh(
          new THREE.BoxGeometry(61.2, 0.03, 25.8),
          residentialGrassMat
        );
        subLawn.position.set(bx, 0.004, bz + side * 17.7);
        subLawn.receiveShadow = true;
        subLawn.userData.noMerge = true;
        staticGroundGroup.add(subLawn);
      }
    } else {
      const blockLawn = new THREE.Mesh(
        new THREE.BoxGeometry(61.2, 0.03, 61.2),
        residentialGrassMat
      );
      blockLawn.position.set(bx, 0.004, bz);
      blockLawn.receiveShadow = true;
      blockLawn.userData.noMerge = true;
      staticGroundGroup.add(blockLawn);

      // Decorative central courtyard trees inside Sunnyvale / Alpine residential blocks
      const variants: ('deciduous' | 'pine' | 'jacaranda')[] = ['jacaranda', 'deciduous', 'pine'];
      const offsets: [number, number][] = [
        [0, -14],
        [-3, 0],
        [3, 14],
      ];
      for (let k = 0; k < offsets.length; k++) {
        destructibleSpawns.push({
          kind: 'tree',
          x: bx + offsets[k][0],
          z: bz + offsets[k][1],
          yaw: k * 1.4,
          treeVariant: isArea51
            ? 'cactus'
            : isAlpine
              ? 'pine'
              : variants[(k + (bz > 0 ? 1 : 0)) % variants.length],
        });
      }
    }
  }

  // 5. Build the 22 House Plots (Sunnyvale vs Bayside Coastal Villas vs Alpine Timber Chalets vs Area 51 Military Barracks)
  const activeHouseSpecs = isArea51
    ? AREA51_HOUSE_SPECS
    : isAlpine
      ? ALPINE_HOUSE_SPECS
      : isBayside
        ? BAYSIDE_HOUSE_SPECS
        : HOUSE_SPECS;
  const houses: HousePlot[] = [];
  const footpathTex = isAlpine ? null : getFootpathTexture(1.0, 3.0);
  const drivewayMat = isArea51
    ? flatMat(0x7c8286, 0.9)
    : isAlpine
      ? flatMat(0x94a3b8, 0.88)
      : footpathTex
        ? new THREE.MeshStandardMaterial({
            color: isBayside ? 0xf8ebd0 : 0xffffff,
            map: footpathTex,
            roughness: 0.9,
            metalness: 0.02,
          })
        : flatMat(isBayside ? 0xe9d8b4 : 0xbac0c8, 0.9);
  const frontDesertTex = isArea51 ? getDesertHardpanTexture(1.6, 1.1) : null;
  const frontLawnTex = isAlpine || isArea51 ? null : getLawnGrassTexture(1.6, 1.1);
  const lawnPatchMat = isArea51
    ? frontDesertTex
      ? new THREE.MeshStandardMaterial({
          color: 0xe6c8a0,
          map: frontDesertTex,
          roughness: 0.94,
          metalness: 0.02,
        })
      : flatMat(0xbd8352, 0.94)
    : isAlpine
      ? flatMat(0xf8fafc, 0.86)
      : frontLawnTex
        ? new THREE.MeshStandardMaterial({
            color: isBayside ? 0xfff5cc : 0xf6fff2,
            map: frontLawnTex,
            emissive: isBayside ? 0x2b3f15 : 0x000000,
            emissiveIntensity: isBayside ? 0.28 : 0,
            roughness: 0.92,
            metalness: 0.02,
          })
        : flatMat(isBayside ? 0x9ad177 : 0x69c552, 0.93);

  // Batch all 22 textured house front lawns & 22 textured driveways into 2 InstancedMeshes (44 -> 2 draw calls!)
  const useInstancedLotGround = !isAlpine;
  const lawnPatchInst = useInstancedLotGround
    ? new THREE.InstancedMesh(
        new THREE.BoxGeometry(14.0, 0.03, 9.8),
        lawnPatchMat,
        activeHouseSpecs.length
      )
    : null;
  const drivewayInst = useInstancedLotGround
    ? new THREE.InstancedMesh(
        new THREE.BoxGeometry(3.6, 0.04, 11.0),
        drivewayMat,
        activeHouseSpecs.length
      )
    : null;
  if (lawnPatchInst) {
    lawnPatchInst.castShadow = false;
    lawnPatchInst.receiveShadow = true;
    lawnPatchInst.userData.noMerge = true;
    lawnPatchInst.matrixAutoUpdate = false;
    staticGroundGroup.add(lawnPatchInst);
  }
  if (drivewayInst) {
    drivewayInst.castShadow = false;
    drivewayInst.receiveShadow = true;
    drivewayInst.userData.noMerge = true;
    drivewayInst.matrixAutoUpdate = false;
    staticGroundGroup.add(drivewayInst);
  }
  const instDummyPos = new THREE.Vector3();
  const instDummyQuat = new THREE.Quaternion();
  const instDummyScale = new THREE.Vector3(1, 1, 1);
  const instDummyMat = new THREE.Matrix4();
  const instUpAxis = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < activeHouseSpecs.length; i++) {
    const spec = activeHouseSpecs[i];
    const lotNormal = new THREE.Vector3(...spec.lotNormal);
    // Driving direction along street so kerb & lot sit on truck's +X (right) side
    const streetTangent = new THREE.Vector3(lotNormal.z, 0, -lotNormal.x);

    const kerbBase = new THREE.Vector3(spec.kerbX, 0, spec.kerbZ);
    // Bins sit right on kerb edge (+0.55m into verge) for easy side-loader reach
    const kerbPos = kerbBase.clone().addScaledVector(lotNormal, 0.55);

    // Driveway offset along +streetTangent by 3.4m
    const drivewayCenter = kerbBase
      .clone()
      .addScaledVector(lotNormal, 6.2)
      .addScaledVector(streetTangent, 3.4);
    const drivewayPos = kerbBase
      .clone()
      .addScaledVector(lotNormal, 4.0)
      .addScaledVector(streetTangent, 3.4);

    // Front lawn centered opposite the driveway
    const lawnCenter = kerbBase
      .clone()
      .addScaledVector(lotNormal, 6.0)
      .addScaledVector(streetTangent, -1.6);

    // House sits back 15.4m from kerb
    const housePos = kerbBase.clone().addScaledVector(lotNormal, 15.4);

    // House local -Z faces road (-lotNormal), local +X aligns with +streetTangent (driveway/garage)
    const houseYaw = Math.atan2(lotNormal.x, lotNormal.z);

    // Distinct bright manicured front lawn patch
    if (lawnPatchInst && drivewayInst) {
      instDummyQuat.setFromAxisAngle(instUpAxis, houseYaw);
      instDummyPos.copy(kerbBase).addScaledVector(lotNormal, 6.4);
      instDummyPos.y = 0.01;
      instDummyMat.compose(instDummyPos, instDummyQuat, instDummyScale);
      lawnPatchInst.setMatrixAt(i, instDummyMat);

      instDummyPos.copy(drivewayCenter);
      instDummyPos.y = 0.022;
      instDummyMat.compose(instDummyPos, instDummyQuat, instDummyScale);
      drivewayInst.setMatrixAt(i, instDummyMat);
    } else {
      const lawnPatch = new THREE.Mesh(new THREE.BoxGeometry(14.0, 0.03, 9.8), lawnPatchMat);
      lawnPatch.position.copy(kerbBase).addScaledVector(lotNormal, 6.4);
      lawnPatch.position.y = 0.01;
      lawnPatch.rotation.y = houseYaw;
      lawnPatch.receiveShadow = true;
      staticGroundGroup.add(lawnPatch);

      // Concrete driveway
      const driveway = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.04, 11.0), drivewayMat);
      driveway.position.copy(drivewayCenter);
      driveway.position.y = 0.022;
      driveway.rotation.y = houseYaw;
      driveway.receiveShadow = true;
      staticGroundGroup.add(driveway);
    }

    // Register destructible House blueprint (DestructiblesManager builds mesh & physics!)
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

    // Register destructible white Picket Fence along the side border of each lot
    const fencePos = kerbBase
      .clone()
      .addScaledVector(lotNormal, 7.6)
      .addScaledVector(streetTangent, -7.1);
    destructibleSpawns.push({
      kind: 'fence',
      x: fencePos.x,
      z: fencePos.z,
      yaw: houseYaw + Math.PI / 2,
      houseIndex: i,
      width: 6.8,
    });

    // Also add a front-yard low corner picket fence on half the lots (kept back 2.8m from kerb)
    if (i % 2 === 1) {
      const frontFencePos = kerbBase
        .clone()
        .addScaledVector(lotNormal, 2.8)
        .addScaledVector(streetTangent, -4.6);
      destructibleSpawns.push({
        kind: 'fence',
        x: frontFencePos.x,
        z: frontFencePos.z,
        yaw: houseYaw,
        houseIndex: i,
        width: 4.8,
      });
    }

    // Front-yard ornamental destructible tree on half the lots (85%+ palms in Bayside, evergreen pines in Alpine!)
    if (i % 2 === 0 || isAlpine) {
      const treePos = kerbBase
        .clone()
        .addScaledVector(lotNormal, 9.2)
        .addScaledVector(streetTangent, -5.2);
      destructibleSpawns.push({
        kind: 'tree',
        x: treePos.x,
        z: treePos.z,
        yaw: i * 0.7,
        houseIndex: i,
        treeVariant: isArea51
          ? 'cactus'
          : isAlpine
            ? 'pine'
            : isBayside
              ? i === 6 || i === 16
                ? 'jacaranda'
                : 'palm'
              : i % 4 === 0
                ? 'jacaranda'
                : 'deciduous',
      });
    }

    houses.push({
      index: i,
      kerbPos,
      lotNormal,
      streetTangent,
      lawnCenter,
      lawnRadius: 6.0,
      housePos,
      drivewayPos,
      color: spec.wallColor,
      roofColor: spec.roofColor,
      width: spec.width,
      depth: spec.depth,
      height: spec.height,
      yaw: houseYaw,
    });
  }

  // 6. Tip / Recycling Depot (or Area 51 Classified Disposal Pit) on South-East Avenue (center = (38, 0, 92), radius = 9.5)
  const tipZone = createTipZone(staticGroundGroup, staticCastersGroup, world, isAlpine, isArea51);

  // 6a. Council Depot / Area 51 Motor Pool immediately East of the Tip (center = (60, 0, 92), radius = 8.5)
  const depotZone = createCouncilDepot(
    staticGroundGroup,
    staticCastersGroup,
    world,
    isAlpine,
    isArea51
  );

  // 6b. Suburb Police Station / Bayside Beach Patrol / Alpine Ski Patrol HQ / Area 51 Military Brig on South-West Avenue (center = (-38, 0, 96))
  const policeStation = createPoliceStation(
    staticGroundGroup,
    staticCastersGroup,
    world,
    isBayside,
    isAlpine,
    isArea51
  );

  // 6c. Bayside Coastal Oceanfront OR Alpine Ski Mountain OR Area 51 Drive-Through Hangars, Laser Gates & Spawns!
  let lifeguardZone: TipZoneInfo | undefined;
  let ocean: OceanInfo | undefined;
  let sandTraps: SandTrapZone[] | undefined;
  let alpine: AlpineInfo | undefined;
  let skiPatrolZone: TipZoneInfo | undefined;
  let summitLodgeZone: TipZoneInfo | undefined;
  let area51: Area51Info | undefined;

  if (isArea51) {
    createArea51SecurityFenceAndCheckpoint(staticGroundGroup, staticCastersGroup, world);
    const { smuggleDropZone, securityDropZone } = createArea51NorthBaseLandmarks(
      staticGroundGroup,
      staticCastersGroup,
      world
    );
    const hangars = createArea51Hangars(staticGroundGroup, staticCastersGroup, world);

    // 7 Timed Laser Security Gates positioned across Classified North Base roads & hangar portals
    const laserGates: Area51LaserGateSpawn[] = [
      { id: 'laser_hangar18_e', x: -56, z: -96, spanAxis: 'z', spanWidth: 11.5, phaseOffset: 0.0, cyclePeriod: 6.0 },
      { id: 'laser_hangar51_w', x: 56, z: -96, spanAxis: 'z', spanWidth: 11.5, phaseOffset: 1.4, cyclePeriod: 6.4 },
      { id: 'laser_hangar23_s', x: -75, z: -146, spanAxis: 'x', spanWidth: 11.5, phaseOffset: 2.7, cyclePeriod: 5.8 },
      { id: 'laser_hangar09_s', x: 75, z: -146, spanAxis: 'x', spanWidth: 11.5, phaseOffset: 0.8, cyclePeriod: 6.8 },
      { id: 'laser_runway_w', x: -32, z: -138, spanAxis: 'z', spanWidth: 13.5, phaseOffset: 3.5, cyclePeriod: 6.2 },
      { id: 'laser_runway_e', x: 32, z: -138, spanAxis: 'z', spanWidth: 13.5, phaseOffset: 4.3, cyclePeriod: 7.2 },
      { id: 'laser_central_spine', x: 0, z: -80, spanAxis: 'x', spanWidth: 11.5, phaseOffset: 2.1, cyclePeriod: 5.6 },
    ];

    // 26 Glowing Green Radioactive Waste Barrel Spawn Coordinates across hangars, crater, reactor & aprons
    const barrelSpawns: Array<{ x: number; z: number }> = [
      // Hangar 18 aprons (4)
      { x: -92, z: -84 },
      { x: -58, z: -84 },
      { x: -92, z: -108 },
      { x: -58, z: -108 },
      // Hangar 51 aprons (4)
      { x: 58, z: -84 },
      { x: 92, z: -84 },
      { x: 58, z: -108 },
      { x: 92, z: -108 },
      // Hangar 23 aprons (3)
      { x: -62, z: -178 },
      { x: -88, z: -178 },
      { x: -62, z: -148 },
      // Hangar 09 aprons (3)
      { x: 62, z: -178 },
      { x: 88, z: -178 },
      { x: 62, z: -148 },
      // Test Site Alpha Crater & Anti-Grav Yard (4)
      { x: -24, z: -112 },
      { x: -44, z: -112 },
      { x: -24, z: -124 },
      { x: -12, z: -162 },
      // Bio-Lab Containment Bunker & Singularity Reactor Pad (4)
      { x: 106, z: -172 },
      { x: 106, z: -192 },
      { x: 26, z: -188 },
      { x: 50, z: -188 },
      // UFO Launch Pad perimeter (2)
      { x: -104, z: -172 },
      { x: -104, z: -192 },
      // Outer Disposal Pit & Checkpoint Apron (2)
      { x: 26, z: 86 },
      { x: -18, z: -50 },
    ];

    // 4 Mini Scout UFO Spawn Coordinates parked cleanly beside each Classified North Base hangar!
    const miniUfoSpawns: Array<{ x: number; z: number }> = [
      { x: -94, z: -104 },
      { x: 94, z: -104 },
      { x: -92, z: -158 },
      { x: 92, z: -158 },
    ];

    area51 = {
      enabled: true,
      hangars,
      laserGates,
      barrelSpawns,
      miniUfoSpawns,
      securityFenceZ: -40,
      secureZoneBounds: { minX: -148, maxX: 148, minZ: -184, maxZ: 0 },
      checkpointPos: new THREE.Vector3(0, 0, -40),
      stargateA: new THREE.Vector3(-140, 0, -138),
      stargateB: new THREE.Vector3(140, 0, -138),
      stargateAYaw: Math.PI * 0.5,
      stargateBYaw: -Math.PI * 0.5,
      energyBeamPos: new THREE.Vector3(0, 0, -152),
      antiGravPadPos: new THREE.Vector3(-34, 0, -118),
      blackHoleGenPos: new THREE.Vector3(38, 0, -196),
      flyableUfoSpawn: new THREE.Vector3(-52, 0, -76),
      smuggleDropZone,
      securityDropZone,
    };
  } else if (isBayside) {
    const coastal = createBaysideOceanfront(
      staticGroundGroup,
      staticCastersGroup,
      world,
      destructibleSpawns
    );
    lifeguardZone = coastal.lifeguardZone;
    ocean = coastal.ocean;
    sandTraps = coastal.sandTraps;
    baysideTaxiZones.push(coastal.cafeZone, coastal.barZone);
    createBaysideInlandStreetscape(staticGroundGroup, staticCastersGroup, destructibleSpawns);
  } else if (isAlpine) {
    const mountain = createAlpineSkiMountainAndHazards(
      staticGroundGroup,
      staticCastersGroup,
      world,
      destructibleSpawns,
      getTerrainHeightAt
    );
    alpine = mountain.alpine;
    skiPatrolZone = mountain.skiPatrolZone;
    summitLodgeZone = mountain.summitLodgeZone;

    // Snow-dusted pine trees lining key Alpine village boulevards!
    const boulevardPines: Array<[number, number]> = [
      [8.5, -66],
      [8.5, -10],
      [8.5, 10],
      [8.5, 66],
      [67.5, -66],
      [67.5, 66],
      [-68, -140],
      [-68, -84],
      [-12, -140],
    ];
    for (let i = 0; i < boulevardPines.length; i++) {
      destructibleSpawns.push({
        kind: 'tree',
        x: boulevardPines[i][0],
        z: boulevardPines[i][1],
        yaw: i * 0.9,
        treeVariant: 'pine',
      });
    }
  }

  // 7. Destructible Street Lamp Posts lining avenues, intersections & North Civic District (arm points out over road)
  // Lamp mesh arm extends along local +X => yaw=0 points +X, yaw=PI points -X, yaw=PI/2 points -Z, yaw=-PI/2 points +Z
  const lampSpecs: [number, number, number][] = [
    // East Ave (x = 76) inner kerb at x = 69.2 (arm toward +X; skip ±38 in Bayside where laneways join!)
    [69.2, 62, 0],
    ...(isBayside ? ([] as [number, number, number][]) : ([[69.2, 38, 0]] as [number, number, number][])),
    [69.2, 12, 0],
    [69.2, -12, 0],
    ...(isBayside ? ([] as [number, number, number][]) : ([[69.2, -38, 0]] as [number, number, number][])),
    [69.2, -62, 0],
    [69.2, -96, 0],
    [69.2, -124, 0],
    // Central Ave (x = 0) west kerb at x = -6.8 (arm toward +X)
    [-6.8, -124, 0],
    [-6.8, -96, 0],
    [-6.8, -62, 0],
    [-6.8, -32, 0],
    [-6.8, -12, 0],
    [-6.8, 12, 0],
    [-6.8, 32, 0],
    [-6.8, 62, 0],
    // West Ave (x = -76) inner kerb at x = -69.2 (arm toward -X)
    [-69.2, -124, Math.PI],
    [-69.2, -96, Math.PI],
    [-69.2, -60, Math.PI],
    [-69.2, -26, Math.PI],
    [-69.2, 14, Math.PI],
    [-69.2, 60, Math.PI],
    // Civic Blvd (z = -148) south kerb at z = -141.2 (arm toward -Z => yaw = PI/2)
    [-54, -141.2, Math.PI / 2],
    [-22, -141.2, Math.PI / 2],
    [22, -141.2, Math.PI / 2],
    [54, -141.2, Math.PI / 2],
    // North St (z = -76) south kerb at z = -69.2 (arm toward -Z => yaw = PI/2)
    [-54, -69.2, Math.PI / 2],
    [-22, -69.2, Math.PI / 2],
    [22, -69.2, Math.PI / 2],
    [54, -69.2, Math.PI / 2],
    // Mid St (z = 0) north kerb at z = -6.8 (arm toward +Z => yaw = -PI/2)
    [-52, -6.8, -Math.PI / 2],
    [-22, -6.8, -Math.PI / 2],
    [22, -6.8, -Math.PI / 2],
    [52, -6.8, -Math.PI / 2],
    // South St (z = 76) north kerb at z = 69.2 (arm toward +Z => yaw = -PI/2)
    [-54, 69.2, -Math.PI / 2],
    [-22, 69.2, -Math.PI / 2],
    [22, 69.2, -Math.PI / 2],
    [54, 69.2, -Math.PI / 2],
    // Bayside narrow laneway warm street lamps tucked cleanly behind tight kerbs
    ...(isBayside
      ? ([
          [11.5, -42.5, -Math.PI / 2],
          [60.5, -42.5, -Math.PI / 2],
          [11.5, 42.5, Math.PI / 2],
          [60.5, 42.5, Math.PI / 2],
        ] as [number, number, number][])
      : ([] as [number, number, number][])),
  ];
  const isInsideArea51Hangar = (x: number, z: number, margin = 2.0): boolean => {
    if (!area51) return false;
    for (let i = 0; i < area51.hangars.length; i++) {
      const h = area51.hangars[i];
      const halfX = (h.roadAxis === 'x' ? h.length : h.width) / 2 + margin;
      const halfZ = (h.roadAxis === 'x' ? h.width : h.length) / 2 + margin;
      if (Math.abs(x - h.centerX) <= halfX && Math.abs(z - h.centerZ) <= halfZ) {
        return true;
      }
    }
    return false;
  };

  for (const [lx, lz, yaw] of lampSpecs) {
    if (isInsideArea51Hangar(lx, lz, 2.2)) continue;
    destructibleSpawns.push({
      kind: 'lamp',
      x: lx,
      z: lz,
      yaw,
    });
  }

  // 8. Knockable Parked Car Spawns (oriented WITH left-hand traffic flow!)
  // Ambient street & shop parked cars (kept clear of traffic lanes, facility bays & Bayside laneway mouths!)
  const parkedCarList: [number, number, number, number][] = [
    // East Ave west kerb (x < 76 -> left-hand traffic heads North -Z => yaw = 0; omitted in Bayside laneway T-junctions)
    ...(isBayside
      ? ([] as [number, number, number, number][])
      : ([
          [71.05, 38, 0, 0xe63946],
          [71.05, -38, 0, 0x457b9d],
        ] as [number, number, number, number][])),
    // Central Ave west kerb (x < 0 -> left-hand traffic heads North -Z => yaw = 0)
    [-4.95, -46, 0, 0x2a9d8f],
    [-4.95, 46, 0, 0xf4a261],
    // North St south/inner kerb (z > -76 -> left-hand traffic heads West -X => yaw = PI/2)
    [-56, -71.05, Math.PI / 2, 0xf9c74f],
    [56, -71.05, Math.PI / 2, 0x9b5de5],
    // Civic Blvd south kerb (z > -148 -> left-hand traffic heads West -X => yaw = PI/2)
    [-38, -143.05, Math.PI / 2, 0x38bdf8],
    [38, -143.05, Math.PI / 2, 0xfbbf24],
    // Mid St inner kerbs (north kerb z < 0 -> East -PI/2; south kerb z > 0 -> West +PI/2)
    [-38, -4.95, -Math.PI / 2, 0x00bbf9],
    [38, 4.95, Math.PI / 2, 0xf15bb5],
    // West Ave east/inner kerb (x > -76 -> left-hand traffic heads South +Z => yaw = PI)
    [-71.05, -38, Math.PI, 0x4cc9f0],
    [-71.05, 38, Math.PI, 0xee9b00],
    // SW Corner Shops Parking Bay (facing shops toward -Z => yaw = 0)
    [-46, 32.5, 0, 0xd62828],
    [-30, 32.5, 0, 0x52b788],
  ];
  for (const [cx, cz, yaw, color] of parkedCarList) {
    if (isInsideArea51Hangar(cx, cz, 3.0)) continue;
    parkedCarSpawns.push({ x: cx, z: cz, yaw, color });
  }

  // Bayside Heights Exclusive Challenge: 7 Parked Cars Directly Blocking Wheelie Bins at the Kerb!
  if (isBayside) {
    const blockerColors = [0xff595e, 0x1982c4, 0xffca3a, 0x8ac926, 0x6a4c93, 0xff924c, 0x00bbf9];
    let blockerColorIdx = 0;
    for (let i = 0; i < houses.length; i++) {
      if (!BAYSIDE_BLOCKED_BIN_HOUSE_INDICES.has(i)) continue;
      const h = houses[i];
      // Positioned right at the kerb directly in front of the bin (kerbPos - lotNormal * 2.1, parallel to kerb!)
      const carX = h.kerbPos.x - h.lotNormal.x * 2.1;
      const carZ = h.kerbPos.z - h.lotNormal.z * 2.1;
      // Flipped +PI to face WITH left-hand traffic flow
      const carYaw = Math.atan2(-h.streetTangent.x, -h.streetTangent.z) + Math.PI;
      parkedCarSpawns.push({
        x: carX,
        z: carZ,
        yaw: carYaw,
        color: blockerColors[blockerColorIdx % blockerColors.length],
      });
      blockerColorIdx++;
    }
  }

  // 9. Floating clouds, instanced lawn/desert dressing (3 draw calls total) & outer perimeter hills/mesas/fences
  createClouds(scene);
  createInstancedFoliage(scene, houses, isBayside, isAlpine, isArea51);
  createPerimeterWorld(
    staticGroundGroup,
    staticCastersGroup,
    world,
    destructibleSpawns,
    isBayside,
    isAlpine,
    isArea51
  );

  if (lawnPatchInst) {
    lawnPatchInst.instanceMatrix.needsUpdate = true;
  }
  if (drivewayInst) {
    drivewayInst.instanceMatrix.needsUpdate = true;
  }

  // 9b. Enterable Building Front Doorways & Batched Low-Poly Welcome Mats (0 extra draw calls!)
  const doorways: BuildingDoorway[] = [];
  const changeRooms: OutfitChangeRoomInfo[] = [];
  const matSurfaceOffsets = new Map<string, number>();
  const neighborhoodSeedBase = isArea51 ? 4000 : isAlpine ? 3000 : isBayside ? 2000 : 1000;

  const registerDoorway = (doorway: BuildingDoorway, surfaceOffsetY: number): void => {
    doorways.push(doorway);
    matSurfaceOffsets.set(doorway.id, surfaceOffsetY);
  };

  // Contextual Drinking Establishments (`kind: 'bar'`) in Sunnyvale ("The Rusty Bin Pub") & Mt. Snowy Alpine ("Alpine Snow-Bunny Tavern")!
  // (Bayside already has Sunset Beach Tavern; Area 51 has The Little A'Le'Inn in area51Layout.ts!)
  if (!isBayside && !isAlpine && !isArea51) {
    const pubDoorway = createNeighborhoodPub(
      staticGroundGroup,
      staticCastersGroup,
      world,
      'sunnyvale'
    );
    registerDoorway(pubDoorway, 0.045);

    // Sunnyvale Depot Gear Lockers right next to the Council Depot forecourt
    changeRooms.push(
      createOutfitChangeRoomBooth(staticGroundGroup, staticCastersGroup, world, {
        id: 'sunnyvale_depot_lockers',
        label: 'Depot Gear Lockers',
        signTitle: 'DEPOT GEAR LOCKERS',
        pos: new THREE.Vector3(71.5, 0, 92.0),
        facingYaw: Math.PI,
        accentColor: 0x38bdf8,
        accentHex: '#38bdf8',
      })
    );
  } else if (isBayside) {
    // Bayside Heights Beachfront Surf Change Room right beside the sandy beach (x ~ +86, clear of roads & lifeguard zone!)
    changeRooms.push(
      createOutfitChangeRoomBooth(staticGroundGroup, staticCastersGroup, world, {
        id: 'bayside_surf_change',
        label: 'Beachfront Surf Change Room',
        signTitle: 'SURF CHANGE ROOM',
        pos: new THREE.Vector3(85.4, 0, -4.0),
        facingYaw: -Math.PI / 2,
        accentColor: 0x22d3ee,
        accentHex: '#22d3ee',
      })
    );
  } else if (isAlpine) {
    const tavernDoorway = createNeighborhoodPub(
      staticGroundGroup,
      staticCastersGroup,
      world,
      'alpine'
    );
    registerDoorway(tavernDoorway, 0.045);

    // Mt. Snowy Alpine Ski Base Gear Lockers right beside the bottom of the ski slopes (near liftBasePos!)
    changeRooms.push(
      createOutfitChangeRoomBooth(staticGroundGroup, staticCastersGroup, world, {
        id: 'alpine_ski_lockers',
        label: 'Ski Base Gear Lockers',
        signTitle: 'SKI BASE LOCKERS',
        pos: new THREE.Vector3(88.5, 0, 2.0),
        facingYaw: -Math.PI / 2,
        accentColor: 0xf97316,
        accentHex: '#fb923c',
        isAlpine: true,
      })
    );
  }

  // Every residential HousePlot across all 4 neighbourhoods (aligned with front porch / front steps)
  for (let i = 0; i < houses.length; i++) {
    const h = houses[i];
    const houseW = h.width ?? 10.0;
    const houseD = h.depth ?? 8.4;
    // Direction from house front wall toward the street/kerb (-lotNormal)
    const dirToRoadX = -h.lotNormal.x;
    const dirToRoadZ = -h.lotNormal.z;
    const exitYaw = Math.atan2(dirToRoadX, dirToRoadZ);
    // Align laterally with each neighbourhood's front door & porch steps in destructibles.ts
    const doorLocalX = isBayside ? houseW * 0.16 : isAlpine ? -0.55 : -0.6;
    // Safely outside house static box collider (depth/2) and clear of front porch/steps geometry
    const frontOffset = houseD / 2 + (isBayside ? 2.85 : isAlpine ? 3.05 : 2.15);
    const entryX = h.housePos.x + h.streetTangent.x * doorLocalX + dirToRoadX * frontOffset;
    const entryZ = h.housePos.z + h.streetTangent.z * doorLocalX + dirToRoadZ * frontOffset;
    const entryY = getTerrainHeightAt(entryX, entryZ);
    const houseLabel = isArea51
      ? `Barracks #${i + 1}`
      : isBayside
        ? `Coastal Villa #${i + 1}`
        : isAlpine
          ? `Alpine Chalet #${i + 1}`
          : `House #${i + 1}`;

    registerDoorway(
      {
        id: `house_${i}`,
        kind: 'house',
        label: houseLabel,
        entryPos: new THREE.Vector3(entryX, entryY, entryZ),
        exitYaw,
        houseIndex: i,
        seed: neighborhoodSeedBase + (i + 1) * 37,
      },
      0.025 // Front lawn patch top sits at y = 0.025
    );
  }

  // Servo storefront doorway across all 4 neighbourhoods (aligned dead-center with Servo door at x = -22.42, 100% unobstructed!)
  const servoEntryX = -22.42;
  const servoEntryZ = 23.15;
  registerDoorway(
    {
      id: 'servo',
      kind: 'servo',
      label: isArea51
        ? 'Area 51 PX & Fuel Depot'
        : isAlpine
          ? 'Alpine Servo'
          : isBayside
            ? 'Bayside Servo'
            : 'Sunnyvale Servo',
      entryPos: new THREE.Vector3(
        servoEntryX,
        getTerrainHeightAt(servoEntryX, servoEntryZ),
        servoEntryZ
      ),
      exitYaw: Math.atan2(0, 1), // Facing South (+Z) toward parking bay & servoZone
      seed: neighborhoodSeedBase + 901,
    },
    0.042 // Corner shop plaza slab top
  );

  // Council Depot Workshop front doorway across all 4 neighbourhoods (aligned cleanly with Workshop Personnel Door on front-right facade)
  const depotEntryX = depotZone.center.x + 5.15;
  const depotEntryZ = 100.25;
  registerDoorway(
    {
      id: 'council_depot',
      kind: 'depot',
      label: isArea51 ? 'Area 51 Motor Pool' : 'Council Depot Workshop',
      entryPos: new THREE.Vector3(
        depotEntryX,
        getTerrainHeightAt(depotEntryX, depotEntryZ),
        depotEntryZ
      ),
      exitYaw: Math.atan2(0, -1), // Facing North (-Z) toward Depot forecourt & South St
      seed: neighborhoodSeedBase + 905,
    },
    0.046 // Depot concrete forecourt top
  );

  // Police Station front entrance doorway across all 4 neighbourhoods (centered with Police Station HQ front steps at x = -38.0)
  const policeEntryX = -38.0;
  const policeEntryZ = 95.2;
  registerDoorway(
    {
      id: 'police_lobby',
      kind: 'police_lobby',
      label: isArea51 ? 'Area 51 Military Brig' : 'Police Station Lobby',
      entryPos: new THREE.Vector3(
        policeEntryX,
        getTerrainHeightAt(policeEntryX, policeEntryZ),
        policeEntryZ
      ),
      exitYaw: Math.atan2(0, -1), // Facing North (-Z) toward South St
      seed: neighborhoodSeedBase + 907,
    },
    0.045 // Police bay driveway top
  );

  // Sector 51 Secret Base Alien Lab Containment Bunker Doorway
  if (isArea51) {
    registerDoorway(
      {
        id: 'area51_lab',
        kind: 'alien_lab',
        label: 'Hangar 18 Alien Lab',
        entryPos: new THREE.Vector3(127.4, 0, -182.0),
        exitYaw: -Math.PI * 0.5, // Facing West (-X) onto the Biohazard Drop-Off Pad!
        seed: 4911,
      },
      0.042 // Containment concrete compound apron top
    );
  }

  // Bayside Heights 4 Esplanade & Civic Landmark Doorways
  if (isBayside) {
    // Bayside Grand Hotel foyer doors (lobby collider ends at z = -98.6, facing South +Z toward taxi bay)
    registerDoorway(
      {
        id: 'bayside_hotel',
        kind: 'hotel',
        label: 'Bayside Grand Hotel',
        entryPos: new THREE.Vector3(38.0, getTerrainHeightAt(38.0, -97.6), -97.6),
        exitYaw: Math.atan2(0, 1),
        seed: 2911,
      },
      0.043 // Travertine resort plaza slab top
    );

    // Beachfront Cafe terrace entrance (cafe collider west face at x = 89.25, on cafeDeck x >= 88.0, facing West -X)
    registerDoorway(
      {
        id: 'bayside_cafe',
        kind: 'cafe',
        label: 'Beachfront Cafe',
        entryPos: new THREE.Vector3(88.5, getTerrainHeightAt(88.5, -28.0), -28.0),
        exitYaw: Math.atan2(-1, 0),
        seed: 2921,
      },
      0.18 // Wooden cafe terrace deck top
    );

    // Sunset Beach Tavern front entrance (tavern collider west face at x = 89.55, on barDeck x >= 88.0, facing West -X)
    registerDoorway(
      {
        id: 'bayside_bar',
        kind: 'bar',
        label: 'Sunset Beach Tavern',
        entryPos: new THREE.Vector3(88.65, getTerrainHeightAt(88.65, 32.0), 32.0),
        exitYaw: -Math.PI / 2,
        seed: 2931,
      },
      0.18 // Wooden coastal tavern deck top
    );

    // Bayside Beach Gym front entrance (gym collider south face at z = -97.4, facing South +Z toward taxi bay)
    registerDoorway(
      {
        id: 'bayside_gym',
        kind: 'gym',
        label: 'Bayside Beach Gym',
        entryPos: new THREE.Vector3(-38.0, getTerrainHeightAt(-38.0, -96.4), -96.4),
        exitYaw: Math.atan2(0, 1),
        seed: 2941,
      },
      0.043 // Gym sandstone plaza slab top
    );
  }

  // Mt. Snowy Alpine Resort Landmark Doorways
  if (isAlpine) {
    // Hot Choc Chalet entrance (chalet collider ends at z = -97.8, veranda deck ends at z = -94.6, facing South +Z)
    registerDoorway(
      {
        id: 'alpine_chalet',
        kind: 'chalet',
        label: 'Hot Choc Chalet',
        entryPos: new THREE.Vector3(-36.0, getTerrainHeightAt(-36.0, -94.0), -94.0),
        exitYaw: Math.atan2(0, 1),
        seed: 3911,
      },
      0.035 // Snow block base top
    );

    // Summit Après-Ski Lodge entrance on y = 42.0 plateau (lodge collider at x >= 246.8, wooden deck at x >= 243.6, facing West -X)
    const summitEntryX = 243.0;
    const summitEntryZ = -8.0;
    registerDoorway(
      {
        id: 'alpine_summit_lodge',
        kind: 'summit_lodge',
        label: 'Summit Après-Ski Lodge',
        entryPos: new THREE.Vector3(
          summitEntryX,
          getTerrainHeightAt(summitEntryX, summitEntryZ),
          summitEntryZ
        ),
        exitYaw: Math.atan2(-1, 0),
        seed: 3921,
      },
      0.0 // Exact summit snow plateau height => mat center sits at getTerrainHeightAt(x, z) + 0.02 (42.02)
    );
  }

  // Build flat low-poly Welcome Mats & Threshold Trim Frames directly into staticGroundGroup before merging!
  const welcomeMatsGroup = new THREE.Group();
  const coirMat = flatMat(0xb88246, 0.9, 0.05);
  const goldTrimMat = flatMat(0xf4c44e, 0.8, 0.05);
  const cyanTrimMat = flatMat(0x22d3ee, 0.8, 0.05);

  for (let i = 0; i < doorways.length; i++) {
    const dw = doorways[i];
    const baseSurfaceY =
      getTerrainHeightAt(dw.entryPos.x, dw.entryPos.z) + (matSurfaceOffsets.get(dw.id) ?? 0);
    const trimMat = dw.kind === 'house' ? goldTrimMat : cyanTrimMat;

    const matGroup = new THREE.Group();
    matGroup.position.set(dw.entryPos.x, baseSurfaceY, dw.entryPos.z);
    matGroup.rotation.y = dw.exitYaw;

    // Subtle bright cyan/gold threshold trim frame
    const trimFrame = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.03, 1.07), trimMat);
    trimFrame.position.y = 0.015;
    trimFrame.castShadow = false;
    trimFrame.receiveShadow = true;
    matGroup.add(trimFrame);

    // Warm golden-brown coir welcome mat (exact 1.5 x 0.04 x 0.95)
    const coirPad = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.04, 0.95), coirMat);
    coirPad.position.y = 0.02;
    coirPad.castShadow = false;
    coirPad.receiveShadow = true;
    matGroup.add(coirPad);

    // Subtle inlaid welcome threshold bar along the street-facing lip
    const accentBar = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.008, 0.08), trimMat);
    accentBar.position.set(0, 0.044, 0.28);
    accentBar.castShadow = false;
    accentBar.receiveShadow = true;
    matGroup.add(accentBar);

    welcomeMatsGroup.add(matGroup);
  }
  staticGroundGroup.add(welcomeMatsGroup);

  // Batch static ground & tall shadow-casting suburb geometry into minimal vertex-colored draw calls
  mergeStaticChildren(staticGroundGroup, {
    castShadow: false,
    receiveShadow: true,
    freezeMatrix: true,
    skip: (o) => Boolean(o.userData.noMerge),
  });
  mergeStaticChildren(staticCastersGroup, {
    castShadow: true,
    receiveShadow: true,
    freezeMatrix: true,
    skip: (o) => Boolean(o.userData.noMerge),
  });
  mergeTexturedChildren(staticCastersGroup, {
    castShadow: true,
    receiveShadow: true,
    freezeMatrix: true,
    skip: (o) => Boolean(o.userData.noMerge),
  });
  mergeStaticEmissiveChildren(staticGroundGroup, {
    castShadow: false,
    receiveShadow: false,
    freezeMatrix: true,
    skip: (o) => Boolean(o.userData.noMerge),
  });
  mergeStaticEmissiveChildren(staticCastersGroup, {
    castShadow: false,
    receiveShadow: false,
    freezeMatrix: true,
    skip: (o) => Boolean(o.userData.noMerge),
  });
  scene.add(staticGroundGroup, staticCastersGroup);

  // Every non-jail shift starts with the Bin Truck parked cleanly at the Council Depot forecourt,
  // facing North (-Z) straight out toward South St (clear of Depot garage walls & street traffic!)
  const truckSpawnPos = new THREE.Vector3(depotZone.center.x, 0.05, depotZone.center.z - 2.5);
  const truckSpawnYaw = 0;

  // Scratch vector to avoid allocations during per-frame checks
  const tmpDiff = new THREE.Vector3();

  const getHouseLawnAt = (x: number, z: number): number => {
    for (let i = 0; i < houses.length; i++) {
      const h = houses[i];
      tmpDiff.set(x - h.kerbPos.x, 0, z - h.kerbPos.z);
      const intoLot = tmpDiff.dot(h.lotNormal);
      if (intoLot < 1.3 || intoLot > 11.0) continue;
      const alongStreet = tmpDiff.dot(h.streetTangent);
      if (Math.abs(alongStreet) <= h.lawnRadius) {
        return h.index;
      }
    }
    return -1;
  };

  const isInTipZone = (x: number, z: number): boolean => {
    const dx = x - tipZone.center.x;
    const dz = z - tipZone.center.z;
    return dx * dx + dz * dz <= tipZone.radius * tipZone.radius;
  };

  const isInSchoolZone = (x: number, z: number): boolean => {
    if (!hasSchool) return false;
    const dx = x - schoolZone.center.x;
    const dz = z - schoolZone.center.z;
    return dx * dx + dz * dz <= schoolZone.radius * schoolZone.radius;
  };

  const isInHospitalZone = (x: number, z: number): boolean => {
    if (!hasHospital) return false;
    const dx = x - hospitalZone.center.x;
    const dz = z - hospitalZone.center.z;
    return dx * dx + dz * dz <= hospitalZone.radius * hospitalZone.radius;
  };

  const isInServoZone = (x: number, z: number): boolean => {
    const dx = x - servoZone.center.x;
    const dz = z - servoZone.center.z;
    return dx * dx + dz * dz <= servoZone.radius * servoZone.radius;
  };

  const isInPond = (x: number, z: number): boolean => {
    if (isAlpine || isArea51) return false; // Frozen solid in Alpine, dry Radioactive Crater in Area 51!
    const nx = (x - pondZone.center.x) / pondZone.radiusX;
    const nz = (z - pondZone.center.z) / pondZone.radiusZ;
    return nx * nx + nz * nz <= 1;
  };

  const getWaterDepthAt = (
    x: number,
    z: number
  ): { inWater: boolean; depth: number; surfaceY: number; floorY: number; isOcean: boolean } => {
    if (isAlpine || isArea51) {
      return {
        inWater: false,
        depth: 0,
        surfaceY: 0,
        floorY: getTerrainHeightAt(x, z),
        isOcean: false,
      };
    }
    if (isBayside && ocean && ocean.enabled && x > ocean.shoreX) {
      const floorY =
        -Math.min(
          ocean.maxDepth,
          Math.max(0, (x - ocean.shoreX) / (ocean.deepStartX - ocean.shoreX)) * ocean.maxDepth
        );
      const depth = Math.max(0, ocean.waterSurfaceY - floorY);
      return {
        inWater: depth > 0.02,
        depth,
        surfaceY: ocean.waterSurfaceY,
        floorY,
        isOcean: true,
      };
    }
    if (isInPond(x, z)) {
      return {
        inWater: true,
        depth: 0.36,
        surfaceY: pondZone.waterLevel,
        floorY: 0,
        isOcean: false,
      };
    }
    return {
      inWater: false,
      depth: 0,
      surfaceY: 0,
      floorY: 0,
      isOcean: false,
    };
  };

  const isInSandTrap = (x: number, z: number): boolean => {
    if (!sandTraps || sandTraps.length === 0) return false;
    for (let i = 0; i < sandTraps.length; i++) {
      const st = sandTraps[i];
      const nx = (x - st.x) / st.radiusX;
      const nz = (z - st.z) / st.radiusZ;
      if (nx * nx + nz * nz <= 1) return true;
    }
    return false;
  };

  const isOnIce = (x: number, z: number): boolean => {
    if (!alpine || !alpine.enabled) return false;
    const zones = alpine.iceZones;
    for (let i = 0; i < zones.length; i++) {
      const iz = zones[i];
      const nx = (x - iz.x) / iz.radiusX;
      const nz = (z - iz.z) / iz.radiusZ;
      if (nx * nx + nz * nz <= 1) return true;
    }
    return false;
  };

  const isInSnowbank = (x: number, z: number): boolean => {
    if (!alpine || !alpine.enabled) return false;
    const zones = alpine.snowbankZones;
    for (let i = 0; i < zones.length; i++) {
      const sb = zones[i];
      const nx = (x - sb.x) / sb.radiusX;
      const nz = (z - sb.z) / sb.radiusZ;
      if (nx * nx + nz * nz <= 1) return true;
    }
    return false;
  };

  return {
    neighborhoodId,
    neighborhoodName,
    hasSchool,
    hasHospital,
    houses,
    tipZone,
    depotZone,
    schoolZone,
    hospitalZone,
    servoZone,
    pondZone,
    policeStation,
    ...(isBayside
      ? {
          lifeguardZone,
          taxiZones: baysideTaxiZones,
          ocean,
          sandTraps,
        }
      : {}),
    ...(isAlpine
      ? {
          alpine,
          skiPatrolZone,
          summitLodgeZone,
          chaletShuttleZone,
        }
      : {}),
    ...(isArea51
      ? {
          area51,
          launchPadZone,
          containmentZone,
        }
      : {}),
    truckSpawnPos,
    truckSpawnYaw,
    worldHalfExtent: isArea51 ? 230 : WORLD_HALF_EXTENT,
    roadNodes,
    roadSegments,
    destructibleSpawns,
    parkedCarSpawns,
    doorways,
    changeRooms,
    getHouseLawnAt,
    isInTipZone,
    isInSchoolZone,
    isInHospitalZone,
    isInServoZone,
    isInPond,
    getWaterDepthAt,
    isInSandTrap,
    getTerrainHeightAt,
    isOnIce,
    isInSnowbank,
  };
}
