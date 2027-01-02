import type {
  GraphicsQuality,
  NeighborhoodId,
  OutfitId,
  SaveProgressData,
  UpgradeId,
  UpgradeLevels,
  UserSettings,
} from '../types';

export interface GraphicsPresetConfig {
  label: string;
  maxDpr: number;
  bloomDefault: boolean;
  shadowsEnabled: boolean;
  shadowMapSize: number;
  shadowExtent: number;
  shadowUpdateInterval: number;
  useEnvMap: boolean;
  cullDistActors: number;
  cullDistProps: number;
  farClip: number;
  fogNear: number;
  fogFar: number;
  solverIterations: number;
}

export const GRAPHICS_PRESETS: Record<GraphicsQuality, GraphicsPresetConfig> = {
  low: {
    label: 'LOW (Max FPS)',
    maxDpr: 0.9,
    bloomDefault: false,
    shadowsEnabled: false,
    shadowMapSize: 512,
    shadowExtent: 34,
    shadowUpdateInterval: 3,
    useEnvMap: false,
    cullDistActors: 95,
    cullDistProps: 85,
    farClip: 480,
    fogNear: 115,
    fogFar: 245,
    solverIterations: 5,
  },
  high: {
    label: 'HIGH (Visuals)',
    maxDpr: 1.25,
    bloomDefault: true,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    shadowExtent: 48,
    shadowUpdateInterval: 1,
    useEnvMap: true,
    cullDistActors: 175,
    cullDistProps: 165,
    farClip: 500,
    fogNear: 155,
    fogFar: 360,
    solverIterations: 8,
  },
};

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
  {
    id: 'alpine',
    name: 'Mt. Snowy Alpine Resort',
    subtitle: 'Icy chalet roads • Skiers, snowbanks, ski-lift rides & alpine rescue!',
    badge: '🏔️',
  },
  {
    id: 'area51',
    name: 'Sector 51 Secret Base',
    subtitle: 'Classified desert base • Drive-through UFO hangars, laser gates, MIB & aliens!',
    badge: '🛸',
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

export interface OutfitDefinition {
  id: OutfitId;
  name: string;
  icon: string;
  cost: number;
  functional: boolean;
  description: string;
  speedMult: number;
  sprintStaminaMult: number;
  swimSpeedMult: number;
  hpOffset: number;
  radiationImmune: boolean;
  iceAndSlopeGrip: boolean;
}

export const OUTFIT_CATALOG: readonly OutfitDefinition[] = [
  {
    id: 'default',
    name: 'Council Hi-Vis Classic',
    icon: '🦺',
    cost: 0,
    functional: false,
    description: 'Standard-issue lime hi-vis vest & teal council cap. Balanced all-rounder.',
    speedMult: 1.0,
    sprintStaminaMult: 1.0,
    swimSpeedMult: 1.0,
    hpOffset: 0,
    radiationImmune: false,
    iceAndSlopeGrip: false,
  },
  {
    id: 'hazmat',
    name: 'Radiation Hazmat Suit',
    icon: '☣️',
    cost: 260,
    functional: true,
    description: '100% Radiation Immunity (no Geiger sickness or HP drain!). Slightly slower walk & higher sprint stamina use.',
    speedMult: 0.86,
    sprintStaminaMult: 1.28,
    swimSpeedMult: 0.82,
    hpOffset: 0,
    radiationImmune: true,
    iceAndSlopeGrip: false,
  },
  {
    id: 'swimwear',
    name: 'Boardies & Flippers',
    icon: '🤿',
    cost: 180,
    functional: true,
    description: 'Turbo 1.75× swim speed across Bayside ocean & ponds! Less padding (-25 Max HP).',
    speedMult: 1.04,
    sprintStaminaMult: 0.95,
    swimSpeedMult: 1.75,
    hpOffset: -25,
    radiationImmune: false,
    iceAndSlopeGrip: false,
  },
  {
    id: 'cold_gear',
    name: 'Alpine Parka & Crampons',
    icon: '🧥',
    cost: 220,
    functional: true,
    description: 'Full grip on black ice & walks right up Mt. Snowy Alpine ski slopes! Slightly heavier movement.',
    speedMult: 0.88,
    sprintStaminaMult: 1.25,
    swimSpeedMult: 0.78,
    hpOffset: 0,
    radiationImmune: false,
    iceAndSlopeGrip: true,
  },
  {
    id: 'hivis_orange',
    name: 'Night-Shift Orange Hi-Vis',
    icon: '🟧',
    cost: 75,
    functional: false,
    description: 'Cosmetic: blazing roadwork-orange high-visibility vest & dark beanie.',
    speedMult: 1.0,
    sprintStaminaMult: 1.0,
    swimSpeedMult: 1.0,
    hpOffset: 0,
    radiationImmune: false,
    iceAndSlopeGrip: false,
  },
  {
    id: 'hivis_pink',
    name: 'Hot-Pink Foreman Vest',
    icon: '🩷',
    cost: 95,
    functional: false,
    description: 'Cosmetic: unmistakable neon-pink council foreman vest & shades.',
    speedMult: 1.0,
    sprintStaminaMult: 1.0,
    swimSpeedMult: 1.0,
    hpOffset: 0,
    radiationImmune: false,
    iceAndSlopeGrip: false,
  },
  {
    id: 'mib_suit',
    name: 'Men in Black Suit',
    icon: '🕶️',
    cost: 160,
    functional: false,
    description: 'Cosmetic: crisp black suit, skinny tie & classified sunglasses.',
    speedMult: 1.0,
    sprintStaminaMult: 1.0,
    swimSpeedMult: 1.0,
    hpOffset: 0,
    radiationImmune: false,
    iceAndSlopeGrip: false,
  },
  {
    id: 'alien_disguise',
    name: 'Roswell Grey Disguise',
    icon: '👽',
    cost: 200,
    functional: false,
    description: 'Cosmetic: totally convincing Sector 51 Grey alien mask & silver jumpsuit.',
    speedMult: 1.0,
    sprintStaminaMult: 1.0,
    swimSpeedMult: 1.0,
    hpOffset: 0,
    radiationImmune: false,
    iceAndSlopeGrip: false,
  },
  {
    id: 'tinfoil_hat',
    name: 'Conspiracy Nutter Fit',
    icon: '📡',
    cost: 120,
    functional: false,
    description: 'Cosmetic: shiny hand-folded tinfoil hat & olive cargo jacket.',
    speedMult: 1.0,
    sprintStaminaMult: 1.0,
    swimSpeedMult: 1.0,
    hpOffset: 0,
    radiationImmune: false,
    iceAndSlopeGrip: false,
  },
] as const;

export const APP_VERSION = '0.9.0';
export const GAME_VERSION = APP_VERSION;
export const JAIL_ARREST_FINE = 200;
export const HOSPITAL_MEDICAL_BILL = 120;
export const DAILY_DEBT_INTEREST_RATE = 0.1;

const SAVE_STORAGE_KEY = 'bts_save_v1';
const SETTINGS_STORAGE_KEY = 'bts_settings_v1';
const SAVE_VERSION = 1;

const PAY_PER_BIN = 28;
const FULL_COMPLETION_BONUS = 180;
const EARLY_END_MULTIPLIER = 0.72;

const HOPPER_CAPACITY_MULTIPLIERS = [1.0, 1.35, 1.75, 2.25] as const;
const TRUCK_MAX_HP_BY_ARMOR = [100, 145, 200, 275] as const;
const PLAYER_MAX_HP_BY_VEST = [100, 150, 200] as const;
const PLAYER_MAX_STAMINA_BY_TIER = [100, 140, 185, 240] as const;

const DEFAULT_USER_SETTINGS: UserSettings = {
  showArmRangeCircles: true,
  bloodAndGore: true,
  graphicsQuality: 'low',
  showFpsCounter: false,
};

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
    maxLevel: 5,
    costs: [150, 340, 650, 1100, 1650],
    levelLabels: [
      'Extended Reach',
      'Heavy-Duty (Lift Cars!)',
      'Sentient Servo-Tendril (Lift Cars & Houses!)',
      'Dual Servo-Tendrils (Left + Right Sides!)',
      'Quad Servo-Tendrils (Jump, Spider-Sprint & Wall-Climb!)',
    ],
    description:
      'Lv1 Reach, Lv2 Lift Cars, Lv3 Sentient Servo-Tendril (Lift Houses!), Lv4 Dual Servo-Tendrils (press [B] to toggle Single/All), Lv5 Quad Servo-Tendrils (4 spider tentacles: [J]/[RB] Jump, Turbo Spider-Sprint on all fours, and climb vertical walls!).',
  },
  {
    id: 'armTractorUnlocked',
    name: 'Graviton Tractor Beam [T]',
    icon: '🛸',
    maxLevel: 1,
    costs: [820],
    levelLabels: ['Primary Servo-Tendril Graviton Tractor Beam'],
    description:
      'Requires UFO Tractor Blueprints hidden on Planet Xenon-9! Cycle beam with [T] (Cyan LEDs), hold [Right-Click]/[LT] to aim & [Left-Click] to pull bins, props & people straight into your hopper!',
  },
  {
    id: 'armLaserUnlocked',
    name: 'Solar-Lance Melter Beam [T]',
    icon: '☀️',
    maxLevel: 1,
    costs: [900],
    levelLabels: ['Primary Servo-Tendril Solar-Lance Melter'],
    description:
      'Requires Solar-Lance Blueprints melted from Hangar 23’s safe! Cycle beam with [T] (Blazing Orange-Red LEDs), aim & fire to melt props, sear scorch trails & set objects and people ablaze!',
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
    id: 'truckArmorTier',
    name: 'Reinforced Bullbar & Chassis',
    icon: '🛡️',
    maxLevel: 3,
    costs: [130, 290, 520],
    levelLabels: ['145 Max Truck HP', '200 Max Truck HP', '275 Max Truck HP (Heavy Armor)'],
    description:
      'Bolts heavy steel plating and a reinforced bullbar to your truck for stronger durability against crashes, explosions & police rams!',
  },
  {
    id: 'woodChipperUnlocked',
    name: 'Wood Chipper Attachment [X]',
    icon: '⚙️',
    maxLevel: 2,
    costs: [520, 950],
    levelLabels: [
      'Hopper Shredder (Trees, Rubbish & People)',
      'Industrial Car-Shredder (Shreds Cars + Faster!)',
    ],
    description:
      'Toggle ON/OFF [X] to deploy whirring hopper blades! Lv1 shreds trees into legal mulch, rubbish & people (cannot shred cars). Lv2 upgrades to titanium teeth that shred entire cars!',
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
  {
    id: 'staminaTier',
    name: 'Driver Cardio & Iced Coffee',
    icon: '⚡',
    maxLevel: 3,
    costs: [100, 220, 400],
    levelLabels: ['140 Max Stamina', '185 Max Stamina', '240 Max Stamina + Fast Regen'],
    description:
      'Fuels longer on-foot sprinting, dodging & fighting stamina with faster recovery between brawls!',
  },
  {
    id: 'combatTier',
    name: 'Council Brawler Gloves',
    icon: '🥊',
    maxLevel: 3,
    costs: [110, 250, 460],
    levelLabels: [
      'Heavy Work Gloves (+Dmg, -Stamina)',
      'Steel-Knuckle Hi-Vis (Big Shove!)',
      'Suburban Heavyweight (KO Punch!)',
    ],
    description:
      'Delivers harder punches & massive shoves against furious locals and cops with lower stamina cost per swing!',
  },
] as const;

export const DEFAULT_UPGRADES: UpgradeLevels = {
  hopperCapacity: 0,
  compactorTier: 0,
  armTier: 0,
  armTractorUnlocked: 0,
  armLaserUnlocked: 0,
  turboTier: 0,
  truckArmorTier: 0,
  amphibiousUnlocked: 0,
  mechUnlocked: 0,
  mechJetpackUnlocked: 0,
  radioDropUnlocked: 0,
  vestTier: 0,
  staminaTier: 0,
  combatTier: 0,
  woodChipperUnlocked: 0,
};

const VALID_OUTFIT_IDS = new Set<OutfitId>(OUTFIT_CATALOG.map((o) => o.id));

export function isValidOutfitId(value: unknown): value is OutfitId {
  return typeof value === 'string' && VALID_OUTFIT_IDS.has(value as OutfitId);
}

export function getOutfitDefinition(id: OutfitId | undefined): OutfitDefinition {
  return OUTFIT_CATALOG.find((o) => o.id === id) ?? OUTFIT_CATALOG[0];
}

function sanitizeOwnedOutfits(raw: unknown): OutfitId[] {
  const result: OutfitId[] = ['default'];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isValidOutfitId(item) && !result.includes(item)) {
        result.push(item);
      }
    }
  }
  return result;
}

const VALID_NEIGHBORHOOD_IDS = new Set<NeighborhoodId>(
  NEIGHBORHOOD_CATALOG.map((entry) => entry.id),
);

export function isValidNeighborhoodId(value: unknown): value is NeighborhoodId {
  return typeof value === 'string' && VALID_NEIGHBORHOOD_IDS.has(value as NeighborhoodId);
}

function createFreshSave(): SaveProgressData {
  return {
    version: SAVE_VERSION,
    bankCash: 0,
    debt: 0,
    shiftNumber: 1,
    totalBinsAllTime: 0,
    upgrades: { ...DEFAULT_UPGRADES },
    unlockedNeighborhoods: ['sunnyvale'],
    selectedNeighborhood: 'sunnyvale',
    startInJailNextShift: false,
    singularityBlueprintsStolen: false,
    energyWeaponTechStolen: false,
    ufoTractorBlueprintsStolen: false,
    ownedOutfits: ['default'],
    equippedOutfit: 'default',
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
      if (isValidNeighborhoodId(item) && !result.includes(item)) {
        result.push(item);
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
    isValidNeighborhoodId(obj.selectedNeighborhood) &&
    unlockedNeighborhoods.includes(obj.selectedNeighborhood)
      ? obj.selectedNeighborhood
      : 'sunnyvale';

  const ownedOutfits = sanitizeOwnedOutfits(obj.ownedOutfits);
  const equippedOutfit: OutfitId =
    isValidOutfitId(obj.equippedOutfit) && ownedOutfits.includes(obj.equippedOutfit)
      ? obj.equippedOutfit
      : 'default';

  return {
    version: SAVE_VERSION,
    bankCash: clampInt(obj.bankCash, 0, Number.MAX_SAFE_INTEGER, 0),
    debt: clampInt(obj.debt, 0, Number.MAX_SAFE_INTEGER, 0),
    shiftNumber: clampInt(obj.shiftNumber, 1, Number.MAX_SAFE_INTEGER, 1),
    totalBinsAllTime: clampInt(obj.totalBinsAllTime, 0, Number.MAX_SAFE_INTEGER, 0),
    upgrades: sanitizeUpgrades(obj.upgrades),
    unlockedNeighborhoods,
    selectedNeighborhood,
    startInJailNextShift: Boolean(obj.startInJailNextShift),
    singularityBlueprintsStolen: Boolean(obj.singularityBlueprintsStolen),
    energyWeaponTechStolen: Boolean(obj.energyWeaponTechStolen),
    ufoTractorBlueprintsStolen: Boolean(obj.ufoTractorBlueprintsStolen),
    ownedOutfits,
    equippedOutfit,
  };
}

export interface FineResult {
  requested: number;
  paidFromCash: number;
  addedToDebt: number;
  remainingCash: number;
  totalDebt: number;
}

export function applyFineOrDebt(save: SaveProgressData, amount: number): FineResult {
  const fine = Math.max(0, Math.round(Number.isFinite(amount) ? amount : 0));
  const currentCash = Math.max(
    0,
    Math.floor(Number.isFinite(save.bankCash) ? save.bankCash : 0),
  );
  const currentDebt = Math.max(
    0,
    Math.floor(Number.isFinite(save.debt) ? save.debt : 0),
  );

  const paidFromCash = Math.min(currentCash, fine);
  const addedToDebt = fine - paidFromCash;

  save.bankCash = currentCash - paidFromCash;
  save.debt = currentDebt + addedToDebt;

  return {
    requested: fine,
    paidFromCash,
    addedToDebt,
    remainingCash: save.bankCash,
    totalDebt: save.debt,
  };
}

export interface DebtPayoffResult {
  grossEarnings: number;
  debtPaid: number;
  bankCashAppliedToDebt: number;
  debtInterestAdded: number;
  netBanked: number;
  remainingDebt: number;
}

export function applyShiftEarningsWithDebt(
  save: SaveProgressData,
  grossEarnings: number,
): DebtPayoffResult {
  const gross = Math.max(0, Math.round(Number.isFinite(grossEarnings) ? grossEarnings : 0));
  const currentCash = Math.max(
    0,
    Math.floor(Number.isFinite(save.bankCash) ? save.bankCash : 0),
  );
  let remainingDebt = Math.max(
    0,
    Math.floor(Number.isFinite(save.debt) ? save.debt : 0),
  );

  // 1. Shift earnings pay debt first
  const debtPaidFromEarnings = Math.min(remainingDebt, gross);
  remainingDebt -= debtPaidFromEarnings;
  const netBanked = gross - debtPaidFromEarnings;
  let cashAfterEarnings = currentCash + netBanked;

  // 2. Leftover banked cash at end of day automatically pays down any remaining debt!
  const bankCashAppliedToDebt = Math.min(remainingDebt, cashAfterEarnings);
  remainingDebt -= bankCashAppliedToDebt;
  cashAfterEarnings -= bankCashAppliedToDebt;

  // 3. Any unpaid debt still remaining accrues 10% daily interest!
  const debtInterestAdded =
    remainingDebt > 0 ? Math.max(5, Math.round(remainingDebt * DAILY_DEBT_INTEREST_RATE)) : 0;
  remainingDebt += debtInterestAdded;

  save.debt = remainingDebt;
  save.bankCash = cashAfterEarnings;

  return {
    grossEarnings: gross,
    debtPaid: debtPaidFromEarnings + bankCashAppliedToDebt,
    bankCashAppliedToDebt,
    debtInterestAdded,
    netBanked,
    remainingDebt: save.debt,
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

export function unlockAllNeighborhoods(save: SaveProgressData): void {
  const allNeighborhoods: NeighborhoodId[] = ['sunnyvale', 'bayside', 'alpine', 'area51'];
  const current = Array.isArray(save.unlockedNeighborhoods) ? save.unlockedNeighborhoods : [];
  const merged: NeighborhoodId[] = [];
  for (const id of current) {
    if (isValidNeighborhoodId(id) && !merged.includes(id)) {
      merged.push(id);
    }
  }
  for (const id of allNeighborhoods) {
    if (!merged.includes(id)) {
      merged.push(id);
    }
  }
  save.unlockedNeighborhoods = merged;
  saveProgress(save);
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

export function getTruckMaxHp(armorTier: number): number {
  const idx = clampInt(armorTier, 0, TRUCK_MAX_HP_BY_ARMOR.length - 1, 0);
  return TRUCK_MAX_HP_BY_ARMOR[idx];
}

export function getPlayerMaxHp(vestTier: number): number {
  const idx = clampInt(vestTier, 0, PLAYER_MAX_HP_BY_VEST.length - 1, 0);
  return PLAYER_MAX_HP_BY_VEST[idx];
}

export function getPlayerMaxStamina(staminaTier: number): number {
  const idx = clampInt(staminaTier, 0, PLAYER_MAX_STAMINA_BY_TIER.length - 1, 0);
  return PLAYER_MAX_STAMINA_BY_TIER[idx];
}

export function loadUserSettings(): UserSettings {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_USER_SETTINGS };
  }
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_USER_SETTINGS };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_USER_SETTINGS };
    }
    const obj = parsed as Partial<UserSettings> & { bloodAndGoreDefaultV2?: boolean };
    const validQuality: GraphicsQuality =
      obj.graphicsQuality === 'high' ? 'high' : 'low';
    // Migrate older pre-v0.4.2 settings (where bloodAndGore defaulted to false) to ON by default once;
    // any explicit toggle saved after v0.4.2 is always respected!
    const goreVal =
      obj.bloodAndGoreDefaultV2 && typeof obj.bloodAndGore === 'boolean'
        ? obj.bloodAndGore
        : DEFAULT_USER_SETTINGS.bloodAndGore;
    return {
      showArmRangeCircles:
        typeof obj.showArmRangeCircles === 'boolean'
          ? obj.showArmRangeCircles
          : DEFAULT_USER_SETTINGS.showArmRangeCircles,
      bloodAndGore: goreVal,
      graphicsQuality: validQuality,
      showFpsCounter:
        typeof obj.showFpsCounter === 'boolean'
          ? obj.showFpsCounter
          : DEFAULT_USER_SETTINGS.showFpsCounter,
    };
  } catch {
    return { ...DEFAULT_USER_SETTINGS };
  }
}

export function saveUserSettings(settings: UserSettings): void {
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    const validQuality: GraphicsQuality =
      settings.graphicsQuality === 'high' ? 'high' : 'low';
    const clean = {
      showArmRangeCircles: Boolean(settings.showArmRangeCircles),
      bloodAndGore: Boolean(settings.bloodAndGore),
      bloodAndGoreDefaultV2: true,
      graphicsQuality: validQuality,
      showFpsCounter: Boolean(settings.showFpsCounter),
    };
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage access errors
  }
}

const SAVE_CODE_PREFIX = 'BTS1-';
const SAVE_OBFUSCATION_KEY = [
  0x5a, 0xc3, 0x71, 0x2f, 0x9e, 0x44, 0xd8, 0x1b,
  0x63, 0xaf, 0x82, 0x0d, 0xe7, 0x39, 0xbc, 0x55,
] as const;

function fnv1a32(bytes: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  let b64: string;
  if (typeof btoa === 'function') {
    b64 = btoa(binary);
  } else {
    const gBuf = (globalThis as unknown as { Buffer?: { from: (arr: Uint8Array) => { toString: (enc: string) => string } } }).Buffer;
    b64 = gBuf ? gBuf.from(bytes).toString('base64') : '';
  }
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(str: string): Uint8Array {
  const padded = str
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(str.length / 4) * 4, '=');
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  const gBuf = (globalThis as unknown as { Buffer?: { from: (s: string, enc: string) => Uint8Array } }).Buffer;
  return gBuf ? new Uint8Array(gBuf.from(padded, 'base64')) : new Uint8Array(0);
}

function xorObfuscate(input: Uint8Array, salt: number): Uint8Array {
  const out = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const keyByte = SAVE_OBFUSCATION_KEY[i % SAVE_OBFUSCATION_KEY.length];
    const mask = (keyByte ^ ((salt + i * 31) & 0xff)) & 0xff;
    out[i] = input[i] ^ mask;
  }
  return out;
}

/**
 * Encodes a SaveProgressData object into a compact, non-human-readable, checksummed
 * transfer code (e.g. `BTS1-...`) suitable for clipboard copy/paste or `.bts` save files.
 */
export function exportSaveCode(data: SaveProgressData): string {
  const clean = sanitizeSaveData(data);
  const json = JSON.stringify(clean);
  const plainBytes = new TextEncoder().encode(json);
  const checksum = fnv1a32(plainBytes);
  const salt = (checksum ^ (plainBytes.length * 73)) & 0xff;
  const masked = xorObfuscate(plainBytes, salt);

  // Packet layout: [salt (1B)] [checksum big-endian (4B)] [obfuscated payload (NB)]
  const packet = new Uint8Array(5 + masked.length);
  packet[0] = salt;
  packet[1] = (checksum >>> 24) & 0xff;
  packet[2] = (checksum >>> 16) & 0xff;
  packet[3] = (checksum >>> 8) & 0xff;
  packet[4] = checksum & 0xff;
  packet.set(masked, 5);

  return `${SAVE_CODE_PREFIX}${bytesToBase64Url(packet)}`;
}

/**
 * Decodes, integrity-checks, and sanitizes an exported `BTS1-...` save code,
 * persisting it to localStorage if valid.
 */
export function importSaveCode(
  rawCode: string,
): { ok: true; data: SaveProgressData } | { ok: false; error: string } {
  const trimmed = (rawCode ?? '').trim().replace(/\s+/g, '');
  if (!trimmed.startsWith(SAVE_CODE_PREFIX)) {
    return {
      ok: false,
      error: 'Invalid save code (must start with BTS1-).',
    };
  }

  try {
    const body = trimmed.slice(SAVE_CODE_PREFIX.length);
    if (body.length < 12) {
      return { ok: false, error: 'Save code is too short or truncated.' };
    }
    const packet = base64UrlToBytes(body);
    if (packet.length < 7) {
      return { ok: false, error: 'Save code payload is corrupted.' };
    }
    const salt = packet[0];
    const expectedChecksum =
      (((packet[1] << 24) | (packet[2] << 16) | (packet[3] << 8) | packet[4]) >>> 0);
    const masked = packet.subarray(5);
    const plainBytes = xorObfuscate(masked, salt);
    const actualChecksum = fnv1a32(plainBytes);
    if (actualChecksum !== expectedChecksum) {
      return {
        ok: false,
        error: 'Save code checksum mismatch — make sure you copied the full code.',
      };
    }

    const jsonStr = new TextDecoder().decode(plainBytes);
    const parsed: unknown = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'Decoded save data is not valid.' };
    }
    const sanitized = sanitizeSaveData(parsed);
    saveProgress(sanitized);
    return { ok: true, data: sanitized };
  } catch {
    return {
      ok: false,
      error: 'Could not decode save code — make sure it is an unmodified BTS1 code.',
    };
  }
}

export function getUpgradeRequirementLock(
  save: SaveProgressData,
  id: UpgradeId,
): string | null {
  const cur = save.upgrades[id] ?? 0;
  if (id === 'compactorTier' && cur === 2 && !save.singularityBlueprintsStolen) {
    return 'Requires Singularity Blueprints from Sector 51 Black Hole Lab';
  }
  if (id === 'armTractorUnlocked' && cur === 0) {
    if (save.upgrades.armTier < 3) {
      return 'Requires Sentient Servo-Tendril (Arm Lv3+)';
    }
    if (!save.ufoTractorBlueprintsStolen) {
      return 'Requires UFO Tractor Blueprints hidden on Planet Xenon-9';
    }
  }
  if (id === 'armLaserUnlocked' && cur === 0) {
    if (save.upgrades.armTier < 3) {
      return 'Requires Sentient Servo-Tendril (Arm Lv3+)';
    }
    if (!save.energyWeaponTechStolen) {
      return 'Requires Solar-Lance Blueprints (melt Hangar 23 safe via Overcharge!)';
    }
  }
  if (id === 'mechJetpackUnlocked' && cur === 0 && save.upgrades.mechUnlocked < 1) {
    return 'Requires Bipedal Bin-Mech unlocked first';
  }
  return null;
}

export function purchaseOrEquipOutfit(
  save: SaveProgressData,
  outfitId: OutfitId,
): { ok: boolean; bought: boolean; message: string } {
  const def = getOutfitDefinition(outfitId);
  const owned = sanitizeOwnedOutfits(save.ownedOutfits);
  save.ownedOutfits = owned;

  if (owned.includes(def.id)) {
    save.equippedOutfit = def.id;
    saveProgress(save);
    return { ok: true, bought: false, message: `Equipped ${def.icon} ${def.name}!` };
  }

  if (save.bankCash < def.cost) {
    return {
      ok: false,
      bought: false,
      message: `Need $${def.cost} for ${def.name} (have $${save.bankCash}).`,
    };
  }

  save.bankCash -= def.cost;
  owned.push(def.id);
  save.ownedOutfits = owned;
  save.equippedOutfit = def.id;
  saveProgress(save);
  return { ok: true, bought: true, message: `Bought & equipped ${def.icon} ${def.name} (-$${def.cost})!` };
}
