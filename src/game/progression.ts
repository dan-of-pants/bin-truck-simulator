import type { NeighborhoodId, SaveProgressData, UpgradeId, UpgradeLevels } from '../types';

export interface NeighborhoodDefinition {
  id: NeighborhoodId;
  name: string;
  subtitle: string;
  badge: string;
}

export const NEIGHBORHOOD_CATALOG: readonly NeighborhoodDefinition[] = [
  {
    id: 'sunnyvale',
    name: 'Sunnyvale Suburbs',
    subtitle: 'Classic leafy suburb • Park, School, Hospital & Servo',
    badge: '🏡',
  },
  {
    id: 'bayside',
    name: 'Bayside Heights',
    subtitle: 'Coastal challenge • Narrow lanes, blocked bins & cyclist packs!',
    badge: '🏖️',
  },
] as const;

export interface UpgradeDefinition {
  id: UpgradeId;
  name: string;
  icon: string;
  maxLevel: number;
  costs: number[];
  levelLabels: string[];
  description: string;
}

const SAVE_STORAGE_KEY = 'bts_save_v1';
const SAVE_VERSION = 1;

const PAY_PER_BIN = 28;
const FULL_COMPLETION_BONUS = 180;
const EARLY_END_MULTIPLIER = 0.72;

const HOPPER_CAPACITY_MULTIPLIERS = [1.0, 1.35, 1.75, 2.25] as const;
const PLAYER_MAX_HP_BY_VEST = [100, 150, 200] as const;

export const UPGRADE_CATALOG: readonly UpgradeDefinition[] = [
  {
    id: 'hopperCapacity',
    name: 'Hopper Capacity',
    icon: '🚛',
    maxLevel: 3,
    costs: [120, 260, 480],
    levelLabels: ['1.35× Capacity', '1.75× Capacity', '2.25× Capacity'],
    description:
      'Expanded hydraulic bin bay — Lv1 1.35×, Lv2 1.75×, Lv3 2.25× capacity so you haul way more bins per Tip run!',
  },
  {
    id: 'compactorTier',
    name: 'Super Compactor',
    icon: '🕳️',
    maxLevel: 3,
    costs: [160, 360, 700],
    levelLabels: [
      'Hydraulic Press',
      'Super-Crusher',
      'Singularity Compactor (Black Hole Risk!)',
    ],
    description:
      'Packs rubbish way denser so you haul more before visiting the Tip. Lv 3 compresses matter so hard repeated compactions can spawn a miniature Black Hole!',
  },
  {
    id: 'armTier',
    name: 'Hydraulic Grabber Arm',
    icon: '🦾',
    maxLevel: 4,
    costs: [150, 340, 650, 1100],
    levelLabels: [
      'Extended Reach',
      'Heavy-Duty (Lift Cars!)',
      'Doc-Ock Tentacle Arm (Lift Cars & Houses!)',
      'Dual Doc-Ock Arms (Left + Right Sides!)',
    ],
    description:
      'Lv1 Extended Reach, Lv2 Heavy-Duty (Lift Cars!), Lv3 Doc-Ock Tentacle Arm (Lift Cars & Houses!), Lv4 Dual Doc-Ock Arms (adds a second articulated arm on the left side of the truck so you can grab from BOTH sides of the street!).',
  },
  {
    id: 'turboTier',
    name: 'Turbo Overdrive',
    icon: '🔥',
    maxLevel: 2,
    costs: [140, 300],
    levelLabels: ['Bigger Nitro Tank & Fast Recharge', 'Supercharged Boost Top Speed'],
    description:
      'Bigger Nitro tank, faster recharge & higher boost top speed for outrageous suburban getaway drifts!',
  },
  {
    id: 'amphibiousUnlocked',
    name: 'Amphibious Submersible Mode',
    icon: '🤿',
    maxLevel: 1,
    costs: [480],
    levelLabels: ['Deep-Sea Submersible Bin Truck'],
    description:
      'Waterproofs your truck to drive along the ocean seabed & lakes! Note: cannot exit cab while >50% underwater.',
  },
  {
    id: 'mechUnlocked',
    name: 'Bipedal Bin-Mech [M]',
    icon: '🤖',
    maxLevel: 1,
    costs: [550],
    levelLabels: ['Bipedal Mech Transform'],
    description:
      'Transform your truck into a stomping Transformers-style mech! (Warning: hopper contents slosh onto the road!)',
  },
  {
    id: 'mechJetpackUnlocked',
    name: 'Mech Jetpack',
    icon: '🚀',
    maxLevel: 1,
    costs: [450],
    levelLabels: ['Twin Back Thrusters (Fly in Mech Mode!)'],
    description:
      'Twin back thrusters for Bipedal Bin-Mech! Hold [F]/[LB] in Mech mode to fly over houses & cops!',
  },
  {
    id: 'radioDropUnlocked',
    name: 'Radio Truck Sky-Drop',
    icon: '📡',
    maxLevel: 1,
    costs: [380],
    levelLabels: ['Sky-Drop Truck Summon [R]/[B]'],
    description:
      'While on foot, press [R]/[B] to summon your Bin Truck from the sky—crushing anything underneath!',
  },
  {
    id: 'vestTier',
    name: 'Hi-Vis Kevlar Vest',
    icon: '🦺',
    maxLevel: 2,
    costs: [90, 200],
    levelLabels: ['150 Max HP', '200 Max HP'],
    description:
      'Boosts on-foot Max HP (100 → 150 → 200) against furious locals & cops!',
  },
] as const;

export const DEFAULT_UPGRADES: UpgradeLevels = {
  hopperCapacity: 0,
  compactorTier: 0,
  armTier: 0,
  turboTier: 0,
  amphibiousUnlocked: 0,
  mechUnlocked: 0,
  mechJetpackUnlocked: 0,
  radioDropUnlocked: 0,
  vestTier: 0,
};

const VALID_NEIGHBORHOOD_IDS = new Set<NeighborhoodId>(
  NEIGHBORHOOD_CATALOG.map((entry) => entry.id),
);

function createFreshSave(): SaveProgressData {
  return {
    version: SAVE_VERSION,
    bankCash: 0,
    shiftNumber: 1,
    totalBinsAllTime: 0,
    upgrades: { ...DEFAULT_UPGRADES },
    unlockedNeighborhoods: ['sunnyvale'],
    selectedNeighborhood: 'sunnyvale',
    startInJailNextShift: false,
  };
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function sanitizeUpgrades(raw: unknown): UpgradeLevels {
  const source =
    raw && typeof raw === 'object' ? (raw as Partial<Record<UpgradeId, unknown>>) : {};
  const result: UpgradeLevels = { ...DEFAULT_UPGRADES };
  for (const def of UPGRADE_CATALOG) {
    result[def.id] = clampInt(source[def.id], 0, def.maxLevel, 0);
  }
  return result;
}

function sanitizeUnlockedNeighborhoods(raw: unknown): NeighborhoodId[] {
  const result: NeighborhoodId[] = ['sunnyvale'];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (
        typeof item === 'string' &&
        VALID_NEIGHBORHOOD_IDS.has(item as NeighborhoodId) &&
        !result.includes(item as NeighborhoodId)
      ) {
        result.push(item as NeighborhoodId);
      }
    }
  }
  return result;
}

function sanitizeSaveData(raw: unknown): SaveProgressData {
  if (!raw || typeof raw !== 'object') {
    return createFreshSave();
  }
  const obj = raw as Partial<SaveProgressData>;
  const unlockedNeighborhoods = sanitizeUnlockedNeighborhoods(obj.unlockedNeighborhoods);
  const selectedNeighborhood: NeighborhoodId =
    typeof obj.selectedNeighborhood === 'string' &&
    unlockedNeighborhoods.includes(obj.selectedNeighborhood as NeighborhoodId)
      ? (obj.selectedNeighborhood as NeighborhoodId)
      : 'sunnyvale';

  return {
    version: SAVE_VERSION,
    bankCash: clampInt(obj.bankCash, 0, Number.MAX_SAFE_INTEGER, 0),
    shiftNumber: clampInt(obj.shiftNumber, 1, Number.MAX_SAFE_INTEGER, 1),
    totalBinsAllTime: clampInt(obj.totalBinsAllTime, 0, Number.MAX_SAFE_INTEGER, 0),
    upgrades: sanitizeUpgrades(obj.upgrades),
    unlockedNeighborhoods,
    selectedNeighborhood,
    startInJailNextShift: Boolean(obj.startInJailNextShift),
  };
}

export function hasExistingSave(): boolean {
  if (typeof localStorage === 'undefined') {
    return false;
  }
  try {
    return localStorage.getItem(SAVE_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function loadProgress(): SaveProgressData {
  if (typeof localStorage === 'undefined') {
    return createFreshSave();
  }
  try {
    const raw = localStorage.getItem(SAVE_STORAGE_KEY);
    if (!raw) {
      return createFreshSave();
    }
    const parsed: unknown = JSON.parse(raw);
    return sanitizeSaveData(parsed);
  } catch {
    return createFreshSave();
  }
}

export function saveProgress(data: SaveProgressData): boolean {
  if (typeof localStorage === 'undefined') {
    return false;
  }
  try {
    const clean = sanitizeSaveData(data);
    localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function resetSavedProgress(): SaveProgressData {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(SAVE_STORAGE_KEY);
    } catch {
      // Ignore storage access errors
    }
  }
  return createFreshSave();
}

export function deleteSavedProgress(): SaveProgressData {
  return resetSavedProgress();
}

export function computeShiftPayout(
  binsCollected: number,
  totalTownBins: number,
): { payout: number; fullShiftPay: number; earlyPenaltyApplies: boolean } {
  const collected = Math.max(0, Math.floor(binsCollected));
  const total = Math.max(0, Math.floor(totalTownBins));
  const fullShiftPay = total * PAY_PER_BIN + FULL_COMPLETION_BONUS;

  if (collected <= 0) {
    return {
      payout: 0,
      fullShiftPay,
      earlyPenaltyApplies: total > 0,
    };
  }

  if (collected < total) {
    return {
      payout: Math.round(collected * PAY_PER_BIN * EARLY_END_MULTIPLIER),
      fullShiftPay,
      earlyPenaltyApplies: true,
    };
  }

  return {
    payout: fullShiftPay,
    fullShiftPay,
    earlyPenaltyApplies: false,
  };
}

export function getHopperCapacityMultiplier(level: number): number {
  const idx = clampInt(level, 0, HOPPER_CAPACITY_MULTIPLIERS.length - 1, 0);
  return HOPPER_CAPACITY_MULTIPLIERS[idx];
}

export function getPlayerMaxHp(vestTier: number): number {
  const idx = clampInt(vestTier, 0, PLAYER_MAX_HP_BY_VEST.length - 1, 0);
  return PLAYER_MAX_HP_BY_VEST[idx];
}
