import './style.css';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  type DepotModalData,
  type GameHudState,
  type GrabbableEntity,
  type GraphicsQuality,
  type NeighborhoodId,
  type OutfitId,
  type ShiftObjective,
  type SpeechBubbleSource,
  type TaxiZoneInfo,
  type TruckTelemetry,
  type UpgradeId,
  type UpgradeShopModalData,
  type WorldPopupSource,
} from './types';
import { createTruckModel } from './truck/model';
import { TruckController } from './truck/chassis';
import { HydraulicArmSystem } from './truck/arm';
import { HopperContentsManager } from './truck/hopper';
import { BipedalMechController } from './truck/mech';
import { OnFootPlayerController } from './player/onfoot';
import { BorrowedVehicleController } from './player/hijack';
import { FlyableUfoController } from './player/ufo';
import { MenuBackdropDiorama } from './player/menuBackdrop';
import {
  GRAPHICS_PRESETS,
  HOSPITAL_MEDICAL_BILL,
  JAIL_ARREST_FINE,
  UPGRADE_CATALOG,
  applyFineOrDebt,
  applyShiftEarningsWithDebt,
  computeShiftPayout,
  deleteSavedProgress,
  exportSaveCode,
  getPlayerMaxHp,
  getUpgradeRequirementLock,
  hasExistingSave,
  importSaveCode,
  loadProgress,
  loadUserSettings,
  purchaseOrEquipOutfit,
  saveProgress,
  saveUserSettings,
  unlockAllNeighborhoods,
} from './game/progression';
import { createSuburb } from './world/suburb';
import { PropsManager } from './world/props';
import { LocalsManager } from './world/locals';
import { DestructiblesManager } from './world/destructibles';
import { TrafficAndPoliceManager } from './world/traffic';
import { SuburbanSpecialsManager } from './world/specials';
import { SideJobsManager } from './world/jobs';
import { CyclistsManager } from './world/cyclists';
import { AlpineResortManager } from './world/alpine';
import { Area51Manager } from './world/area51';
import { TipWorkersManager } from './world/tipWorkers';
import { WaypointBeacon } from './world/waypoint';
import { WoodChipperSystem } from './world/chipper';
import { InteriorManager, type InteriorActionContext } from './world/interiors';
import { RadioSkyDropController } from './world/jail';
import { BlackHoleManager } from './world/blackhole';
import { GoreEffectsManager } from './world/gore';
import { AtmosphereController } from './world/atmosphere';
import { ProceduralAudioSynth } from './audio/synth';
import { HudOverlay } from './ui/hud';
import { TitleMenuOverlay } from './ui/menu';
import { PostFxPipeline } from './render/postfx';
import { deduplicateSceneMaterials } from './utils/optimize';

interface ExhaustPuff {
  mesh: THREE.Mesh;
  active: boolean;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
}

const COMBO_WINDOW_SEC = 5.5;
const SERVO_MEAL_COST = 15;
const SERVO_MEAL_HEAL = 60;
const WITNESS_BRIBE_COST = 25;
const LATE_CURFEW_FEE = 120;
const TOTALLED_TRUCK_FEE = 180;

const INTERIOR_OCCUPANT_QUOTES = [
  'HEY! I WAS WATCHING THE FOOTY!',
  'MY LIVING ROOM!!',
  'I JUST VACUUMED IN HERE!',
  'WHO KNOCKED DOWN MY WALL?!',
  'MIND THE TELLEY, MATE!',
];

function bootstrap(): void {
  const appEl = document.getElementById('app');
  const hudEl = document.getElementById('hud-root');
  if (!appEl || !hudEl) {
    throw new Error('Missing #app or #hud-root container elements.');
  }

  // --- Load Persistent Save, Upgrades & Selected Neighbourhood ---
  const hasSaveOnLaunch = hasExistingSave();
  let skipMenuOnce = false;
  try {
    skipMenuOnce = window.sessionStorage.getItem('bts_skip_menu_once') === '1';
    window.sessionStorage.removeItem('bts_skip_menu_once');
  } catch {
    skipMenuOnce = false;
  }

  let saveData = loadProgress();
  let userSettings = loadUserSettings();
  const startedInJail = saveData.startInJailNextShift;
  if (startedInJail) {
    saveData.startInJailNextShift = false;
    saveProgress(saveData);
  }
  const showTitleOnLaunch = !skipMenuOnce;

  // --- Three.js Scene, Camera & Renderer ---
  let activePreset = GRAPHICS_PRESETS[userSettings.graphicsQuality];
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x98d8ff);
  scene.fog = new THREE.Fog(0x98d8ff, activePreset.fogNear, activePreset.fogFar);

  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.2,
    activePreset.farClip
  );

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, activePreset.maxDpr));
  renderer.shadowMap.enabled = activePreset.shadowsEnabled;
  renderer.shadowMap.autoUpdate = activePreset.shadowUpdateInterval <= 1;
  renderer.shadowMap.needsUpdate = activePreset.shadowsEnabled;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  appEl.appendChild(renderer.domElement);

  const hemiLight = new THREE.HemisphereLight(0xfff9e6, 0x6ba353, 0.88);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff4d6, 1.48);
  sunLight.position.set(48, 82, 36);
  sunLight.castShadow = activePreset.shadowsEnabled;
  sunLight.shadow.mapSize.width = activePreset.shadowMapSize;
  sunLight.shadow.mapSize.height = activePreset.shadowMapSize;
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 230;
  const shadowExtent = activePreset.shadowExtent;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.bias = -0.0006;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const atmosphere = new AtmosphereController(scene, hemiLight, sunLight, renderer, {
    neighborhoodId: saveData.selectedNeighborhood,
  });
  atmosphere.setEnvironmentEnabled(activePreset.useEnvMap);
  const postFx = new PostFxPipeline(
    renderer,
    scene,
    camera,
    activePreset.bloomDefault,
    userSettings.graphicsQuality
  );

  // --- cannon-es Physics World ---
  const world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -14.5, 0),
  });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.allowSleep = true;
  (world.solver as CANNON.GSSolver).iterations = activePreset.solverIterations;

  let shadowFrameCounter = 0;
  let fpsSmoothed = 60;

  function applyGraphicsQuality(quality: GraphicsQuality, syncBloomToPreset = true): void {
    activePreset = GRAPHICS_PRESETS[quality];
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, activePreset.maxDpr));
    renderer.setSize(window.innerWidth, window.innerHeight);

    renderer.shadowMap.enabled = activePreset.shadowsEnabled;
    renderer.shadowMap.autoUpdate = activePreset.shadowUpdateInterval <= 1;
    sunLight.castShadow = activePreset.shadowsEnabled;
    if (
      sunLight.shadow.mapSize.width !== activePreset.shadowMapSize ||
      sunLight.shadow.mapSize.height !== activePreset.shadowMapSize
    ) {
      sunLight.shadow.mapSize.width = activePreset.shadowMapSize;
      sunLight.shadow.mapSize.height = activePreset.shadowMapSize;
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
    }
    const ext = activePreset.shadowExtent;
    sunLight.shadow.camera.left = -ext;
    sunLight.shadow.camera.right = ext;
    sunLight.shadow.camera.top = ext;
    sunLight.shadow.camera.bottom = -ext;
    sunLight.shadow.camera.updateProjectionMatrix();
    if (activePreset.shadowsEnabled) {
      renderer.shadowMap.needsUpdate = true;
    }

    camera.far = activePreset.farClip;
    camera.updateProjectionMatrix();
    if (scene.fog instanceof THREE.Fog && !underwaterTintActive) {
      scene.fog.near = activePreset.fogNear;
      scene.fog.far = activePreset.fogFar;
    }

    atmosphere.setEnvironmentEnabled(activePreset.useEnvMap);
    postFx.setQuality(quality);
    if (syncBloomToPreset) {
      postFx.setEnabled(activePreset.bloomDefault);
    }
    postFx.resize(window.innerWidth, window.innerHeight);
    (world.solver as CANNON.GSSolver).iterations = activePreset.solverIterations;
  }

  function cycleGraphicsQuality(): GraphicsQuality {
    const next: GraphicsQuality = userSettings.graphicsQuality === 'low' ? 'high' : 'low';
    userSettings = {
      ...userSettings,
      graphicsQuality: next,
    };
    saveUserSettings(userSettings);
    applyGraphicsQuality(next, true);
    return next;
  }

  const groundMaterial = new CANNON.Material('ground');
  const truckMaterial = new CANNON.Material('truck');
  const propMaterial = new CANNON.Material('prop');
  const vehicleMaterial = new CANNON.Material('vehicle');

  world.addContactMaterial(
    new CANNON.ContactMaterial(groundMaterial, truckMaterial, { friction: 0.0, restitution: 0.02 })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(groundMaterial, vehicleMaterial, { friction: 0.0, restitution: 0.05 })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(truckMaterial, vehicleMaterial, { friction: 0.25, restitution: 0.42 })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(vehicleMaterial, vehicleMaterial, { friction: 0.28, restitution: 0.35 })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(groundMaterial, propMaterial, { friction: 0.48, restitution: 0.28 })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(truckMaterial, propMaterial, { friction: 0.22, restitution: 0.36 })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(vehicleMaterial, propMaterial, { friction: 0.24, restitution: 0.35 })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(propMaterial, propMaterial, { friction: 0.4, restitution: 0.25 })
  );

  // --- Audio & Shift State ---
  const audio = new ProceduralAudioSynth();
  let audioUnlocked = false;

  let menace = 0;
  let binsEmptied = 0;
  let sideJobPayThisShift = 0;
  let comboCount = 0;
  let comboTimer = 0;
  let popupCounter = 0;
  let dropOffCooldown = 0;
  let servoBuyCooldown = 0;
  let truckDamageToastCooldown = 0;
  let carDamageToastCooldown = 0;
  let recentPlayerActionTimer = 0;
  let woodChipperActive = false;
  let drunkLevel = 0;
  let vomitTimer = 0;
  let chipperLoadTimer = 0;
  let chipperWitnessCooldown = 0;
  let chipperMulchToastCooldown = 0;
  let isPaused = false;
  let announcedNightClosed = false;
  let shiftEndedByCurfewOrWreck = false;
  let pollutionToastCooldown = 0;
  let blackHoleAbsorbToastCooldown = 0;
  let underwaterTintActive = false;
  const underwaterBgColor = new THREE.Color(0x0c4a6e);
  let depotModal: DepotModalData | null = null;
  let upgradeShopModal: UpgradeShopModalData | null = null;
  const activePopups: WorldPopupSource[] = [];

  // Build selected neighbourhood (Sunnyvale Suburbs, Bayside Heights, or Mt. Snowy Alpine Resort!)
  const layout = createSuburb(scene, world, groundMaterial, saveData.selectedNeighborhood);
  const waypointBeacon = new WaypointBeacon(scene);
  const truckRig = createTruckModel();
  const woodChipper = new WoodChipperSystem(scene, truckRig, layout);
  const interiorManager = new InteriorManager(scene, layout.neighborhoodId);
  interiorManager.setJukeboxCallback((playing) => {
    audio.setJukeboxMusic(playing && !isPaused);
  });
  const initialTruckPos = startedInJail
    ? layout.policeStation.truckOutsidePos.clone()
    : new THREE.Vector3(layout.truckSpawnPos.x, 0.05, layout.truckSpawnPos.z);
  const initialTruckYaw = startedInJail
    ? layout.policeStation.truckOutsideYaw
    : layout.truckSpawnYaw;

  // Forward declarations for callbacks referenced by HUD
  let truckController!: TruckController;
  let armSystem!: HydraulicArmSystem;
  let mechController!: BipedalMechController;
  let onFootPlayer!: OnFootPlayerController;
  let trafficManager!: TrafficAndPoliceManager;
  let totalTownBins = 28;

  const sideJobsLabel =
    layout.neighborhoodId === 'alpine'
      ? 'Complete 2 Side Jobs (Ski Patrol / Shuttle)'
      : layout.neighborhoodId === 'bayside'
        ? 'Complete 2 Side Jobs (Lifeguard / Taxi)'
        : 'Complete 2 Side Jobs (School / Hospital)';

  const objectives: ShiftObjective[] = [
    { id: 'empty_bins', label: 'Collect All Town Bins', current: 0, target: 28, completed: false, isMischief: false },
    { id: 'side_jobs', label: sideJobsLabel, current: 0, target: 2, completed: false, isMischief: false },
    { id: 'bin_locals', label: 'Bin 2 Grumpy Locals', current: 0, target: 2, completed: false, isMischief: true },
    { id: 'steal_gnomes', label: 'Steal 3 Garden Gnomes', current: 0, target: 3, completed: false, isMischief: true },
    { id: 'knock_bins', label: 'Knock Over 4 Bins', current: 0, target: 4, completed: false, isMischief: true },
    { id: 'wreck_stuff', label: 'Smash 6 Trees, Lamps or Houses', current: 0, target: 6, completed: false, isMischief: true },
    { id: 'yeet_props', label: 'Yeet 3 Items Mid-Swing', current: 0, target: 3, completed: false, isMischief: true },
    { id: 'dump_tip', label: 'Dump a Load at the Tip Zone', current: 0, target: 1, completed: false, isMischief: false },
  ];

  function refreshShopModal(): void {
    if (!upgradeShopModal) return;
    upgradeShopModal = {
      ...upgradeShopModal,
      bankCash: saveData.bankCash,
      debt: saveData.debt,
      shiftNumber: saveData.shiftNumber,
      upgrades: { ...saveData.upgrades },
      unlockedNeighborhoods: [...saveData.unlockedNeighborhoods],
      selectedNeighborhood: saveData.selectedNeighborhood,
      savedFlash: false,
    };
  }

  function buildDepotModalData(): DepotModalData {
    const payCalc = computeShiftPayout(binsEmptied, totalTownBins);
    return {
      bankCash: saveData.bankCash,
      debt: saveData.debt,
      upgrades: { ...saveData.upgrades },
      singularityBlueprintsStolen: Boolean(saveData.singularityBlueprintsStolen),
      energyWeaponTechStolen: Boolean(saveData.energyWeaponTechStolen),
      ufoTractorBlueprintsStolen: Boolean(saveData.ufoTractorBlueprintsStolen),
      ownedOutfits: [...(saveData.ownedOutfits ?? ['default'])],
      equippedOutfit: saveData.equippedOutfit ?? 'default',
      truckHp: truckController.getTruckHp(),
      truckMaxHp: truckController.getTruckMaxHp(),
      repairCost: truckController.getRepairCost(),
      binsCollected: binsEmptied,
      totalTownBins,
      allBinsCollected: binsEmptied >= totalTownBins,
      projectedShiftPay: payCalc.payout,
      earlyPenaltyApplies: payCalc.earlyPenaltyApplies,
      tipClosedForNight: atmosphere.isTipClosedForNight(),
    };
  }

  function refreshDepotModal(): void {
    if (!depotModal) return;
    depotModal = buildDepotModalData();
  }

  function applyAllUpgrades(): void {
    armSystem.applyUpgrades(saveData.upgrades);
    armSystem.setShowRangeCircles(userSettings.showArmRangeCircles);
    hopperContents.setWoodChipperTier(saveData.upgrades.woodChipperUnlocked);
    truckController.applyTurboUpgrade(saveData.upgrades.turboTier);
    truckController.applyArmorUpgrade(saveData.upgrades.truckArmorTier);
    truckController.setAmphibiousMode(saveData.upgrades.amphibiousUnlocked >= 1);
    mechController.setJetpackUnlocked(saveData.upgrades.mechJetpackUnlocked >= 1);
    onFootPlayer.setMaxHp(getPlayerMaxHp(saveData.upgrades.vestTier));
    onFootPlayer.setOutfit(saveData.equippedOutfit ?? 'default');
    onFootPlayer.applyStaminaUpgrade(saveData.upgrades.staminaTier);
    onFootPlayer.applyCombatUpgrade(saveData.upgrades.combatTier);
  }

  function openEndOfShiftGarage(
    wasArrested: boolean,
    penaltyFee = 0,
    penaltyReason: string | null = null
  ): void {
    interiorManager.forceExitImmediate();
    audio.setJukeboxMusic(false);
    onFootPlayer.clearActivityPose();
    drunkLevel = 0;
    radiationLevel = 0;
    stargateRadTimer = 0;
    vomitTimer = 0;
    audio.setGeigerRate(0);
    audio.setBeamHum('none', false);
    onFootPlayer.setDrunkLevel(0);
    onFootPlayer.setRadiationLevel(0);
    truckController.setDrunkLevel(0);
    hud.closeWardrobeModal();
    depotModal = null;
    isPaused = false;
    const { payout } = computeShiftPayout(binsEmptied, totalTownBins);
    const grossPayout = wasArrested ? Math.round(payout * 0.5) : payout;
    const appliedPenalty = Math.max(0, Math.round(penaltyFee));
    const jailFine = wasArrested ? JAIL_ARREST_FINE : 0;

    // 1. Charge any shift penalties & jail fine first (unaffordable remainder adds to debt)
    if (appliedPenalty + jailFine > 0) {
      applyFineOrDebt(saveData, appliedPenalty + jailFine);
    }

    // 2. Shift earnings automatically pay down any existing debt first before banking cash
    const payoff = applyShiftEarningsWithDebt(saveData, grossPayout);
    saveData.totalBinsAllTime += binsEmptied;

    let newlyUnlocked: NeighborhoodId | null = null;
    if (!wasArrested && appliedPenalty === 0 && binsEmptied >= totalTownBins) {
      if (
        layout.neighborhoodId === 'sunnyvale' &&
        !saveData.unlockedNeighborhoods.includes('bayside')
      ) {
        saveData.unlockedNeighborhoods.push('bayside');
        newlyUnlocked = 'bayside';
      } else if (
        layout.neighborhoodId === 'bayside' &&
        !saveData.unlockedNeighborhoods.includes('alpine')
      ) {
        saveData.unlockedNeighborhoods.push('alpine');
        newlyUnlocked = 'alpine';
      } else if (
        layout.neighborhoodId === 'alpine' &&
        !saveData.unlockedNeighborhoods.includes('area51')
      ) {
        saveData.unlockedNeighborhoods.push('area51');
        newlyUnlocked = 'area51';
      }
    }

    if (wasArrested) {
      saveData.startInJailNextShift = true;
    }

    saveProgress(saveData);
    if (payoff.netBanked > 0 && !wasArrested) {
      audio.playCashRegister();
    }

    upgradeShopModal = {
      bankCash: saveData.bankCash,
      debt: saveData.debt,
      shiftNumber: saveData.shiftNumber,
      lastShiftEarnings: payoff.netBanked,
      grossShiftEarnings: payoff.grossEarnings,
      debtPaid: payoff.debtPaid,
      bankCashAppliedToDebt: payoff.bankCashAppliedToDebt,
      debtInterestAdded: payoff.debtInterestAdded,
      remainingDebt: payoff.remainingDebt,
      jailFine,
      lastShiftBins: binsEmptied,
      lastShiftTotalBins: totalTownBins,
      upgrades: { ...saveData.upgrades },
      unlockedNeighborhoods: [...saveData.unlockedNeighborhoods],
      selectedNeighborhood: saveData.selectedNeighborhood,
      newlyUnlockedNeighborhood: newlyUnlocked,
      wasArrested,
      penaltyFee: appliedPenalty,
      penaltyReason,
      savedFlash: false,
    };
  }

  const hud = new HudOverlay(hudEl, {
    onToggleMute: () => {
      unlockAudio();
      audio.setMuted(!audio.isMuted());
    },
    onToggleBloom: () => {
      postFx.setEnabled(!postFx.isEnabled());
      hud.showToast(`Bloom: ${postFx.isEnabled() ? 'ON' : 'OFF'}`, 'info');
    },
    onToggleArmRangeCircles: () => {
      userSettings = {
        ...userSettings,
        showArmRangeCircles: !userSettings.showArmRangeCircles,
      };
      saveUserSettings(userSettings);
      armSystem.setShowRangeCircles(userSettings.showArmRangeCircles);
      titleMenu.setShowArmRangeCircles(userSettings.showArmRangeCircles);
      hud.showToast(
        `Arm Range Circles: ${userSettings.showArmRangeCircles ? 'ON' : 'OFF'}`,
        'info'
      );
    },
    onToggleBloodAndGore: () => {
      userSettings = {
        ...userSettings,
        bloodAndGore: !userSettings.bloodAndGore,
      };
      saveUserSettings(userSettings);
      goreFx.setEnabled(userSettings.bloodAndGore);
      hopperContents.setGoreEnabled(userSettings.bloodAndGore);
      titleMenu.setBloodAndGore(userSettings.bloodAndGore);
      hud.showToast(
        `Blood & Gore: ${userSettings.bloodAndGore ? 'ON 🩸' : 'OFF'}`,
        'info'
      );
    },
    onCycleGraphicsQuality: () => {
      const next = cycleGraphicsQuality();
      titleMenu.setGraphicsQuality(next);
      hud.showToast(`Graphics Quality: ${GRAPHICS_PRESETS[next].label}`, 'info');
    },
    onToggleFpsCounter: () => {
      userSettings = {
        ...userSettings,
        showFpsCounter: !userSettings.showFpsCounter,
      };
      saveUserSettings(userSettings);
      titleMenu.setShowFpsCounter(userSettings.showFpsCounter);
      hud.showToast(
        `FPS Counter: ${userSettings.showFpsCounter ? 'ON' : 'OFF'}`,
        'info'
      );
    },
    onTogglePause: () => {
      if (depotModal || upgradeShopModal) return;
      isPaused = !isPaused;
    },
    onSetWaypoint: (pos) => {
      if (pos) {
        const groundY = layout.getTerrainHeightAt?.(pos.x, pos.z) ?? 0;
        waypointBeacon.setWaypoint(pos.x, groundY, pos.z);
        hud.showToast('📍 WAYPOINT SET! Follow the glowing sky-beam!', 'info');
      } else {
        waypointBeacon.clearWaypoint();
        hud.showToast('📍 Waypoint cleared.', 'info');
      }
    },
    onDepotRepair: () => {
      const cost = truckController.getRepairCost();
      if (cost <= 0) {
        hud.showToast('✓ Bin Truck is already at 100% durability!', 'info');
        return;
      }
      if (saveData.bankCash < cost) {
        hud.showToast(`Need $${cost} to repair the Bin Truck!`, 'info');
        return;
      }
      saveData.bankCash -= cost;
      truckController.repairToFull();
      mechController.setDamageRatio(1.0);
      saveProgress(saveData);
      audio.playRepairWrench();
      hud.showToast(`🔧 Bin Truck repaired to 100% (-$${cost})!`, 'cash');
      refreshDepotModal();
    },
    onDepotClose: () => {
      depotModal = null;
    },
    onDepotEndShift: () => {
      openEndOfShiftGarage(false);
    },
    onReturnToMainMenu: () => {
      saveProgress(saveData);
      try {
        window.sessionStorage.removeItem('bts_skip_menu_once');
      } catch {
        // Ignore storage restrictions
      }
      window.location.reload();
    },
    onBuyUpgrade: (upgradeId: UpgradeId) => {
      const def = UPGRADE_CATALOG.find((u) => u.id === upgradeId);
      if (!def) return;
      const curLvl = saveData.upgrades[upgradeId];
      if (curLvl >= def.maxLevel) return;
      const lockReason = getUpgradeRequirementLock(saveData, upgradeId);
      if (lockReason) {
        hud.showToast(`🔒 ${lockReason}`, 'info');
        return;
      }
      const cost = def.costs[curLvl];
      if (saveData.bankCash < cost) {
        hud.showToast(`Need $${cost} for ${def.name}!`, 'info');
        return;
      }
      saveData.bankCash -= cost;
      saveData.upgrades[upgradeId] = curLvl + 1;
      applyAllUpgrades();
      saveProgress(saveData);
      audio.playRepairWrench();
      hud.showToast(`UPGRADED: ${def.name} → ${def.levelLabels[curLvl]}!`, 'cash');
      refreshDepotModal();
      refreshShopModal();
    },
    onSelectOutfit: (outfitId: OutfitId) => {
      const res = purchaseOrEquipOutfit(saveData, outfitId);
      if (!res.ok) {
        hud.showToast(res.message, 'info');
        return;
      }
      onFootPlayer.setOutfit(saveData.equippedOutfit ?? 'default');
      audio.playCashRegister();
      hud.showToast(res.message, res.bought ? 'cash' : 'info');
      refreshDepotModal();
      if (hud.isWardrobeModalOpen()) {
        hud.updateWardrobeModal({
          bankCash: saveData.bankCash,
          ownedOutfits: [...(saveData.ownedOutfits ?? ['default'])],
          equippedOutfit: saveData.equippedOutfit ?? 'default',
          roomLabel: activeWardrobeRoomLabel,
        });
      }
    },
    onCloseWardrobe: () => {
      hud.closeWardrobeModal();
    },
    onSelectNeighborhood: (id: NeighborhoodId) => {
      if (!saveData.unlockedNeighborhoods.includes(id)) return;
      saveData.selectedNeighborhood = id;
      saveProgress(saveData);
      refreshShopModal();
    },
    onStartNextShift: () => {
      saveData.shiftNumber += 1;
      saveProgress(saveData);
      try {
        window.sessionStorage.setItem('bts_skip_menu_once', '1');
      } catch {
        // Ignore storage restrictions
      }
      window.location.reload();
    },
    onContinueShift: () => {
      depotModal = null;
      upgradeShopModal = null;
    },
    onRestartShift: () => {
      try {
        window.sessionStorage.setItem('bts_skip_menu_once', '1');
      } catch {
        // Ignore storage restrictions
      }
      window.location.reload();
    },
  });

  function unlockAudio(): void {
    if (audioUnlocked) return;
    audioUnlocked = true;
    audio.init();
    hud.hideAudioPrompt();
  }

  const onFirstGesture = (): void => {
    unlockAudio();
    window.removeEventListener('pointerdown', onFirstGesture);
    window.removeEventListener('keydown', onFirstGesture);
  };
  window.addEventListener('pointerdown', onFirstGesture);
  window.addEventListener('keydown', onFirstGesture);

  function spawnWorldPopup(
    text: string,
    worldPos: THREE.Vector3,
    color: WorldPopupSource['color'] = 'gold'
  ): void {
    if (activePopups.length >= 16) {
      activePopups.shift();
    }
    activePopups.push({
      id: `pop_${++popupCounter}`,
      text,
      worldPos: worldPos.clone().add(new THREE.Vector3(0, 2.2, 0)),
      color,
      age: 0,
      maxAge: 1.35,
    });
  }

  function bumpChaosCombo(): number {
    comboCount = Math.min(20, comboCount + 1);
    comboTimer = COMBO_WINDOW_SEC;
    if (comboCount >= 2) {
      audio.playComboChime(comboCount);
    }
    return comboCount;
  }

  function incrementObjective(id: string, delta = 1): void {
    const obj = objectives.find((o) => o.id === id);
    if (!obj) return;
    const wasCompleted = obj.completed;
    obj.current = Math.min(obj.target, obj.current + delta);
    if (obj.current >= obj.target && !wasCompleted) {
      obj.completed = true;
      hud.showToast(`CHECKLIST DONE: ${obj.label}!`, obj.isMischief ? 'menace' : 'cash');
      audio.playCashRegister();
    }
  }

  function adjustMenace(delta: number): void {
    menace = Math.min(100, Math.max(0, menace + delta));
  }

  function isPlayerResponsibleAt(pos: THREE.Vector3, causedByPlayer?: boolean): boolean {
    if (causedByPlayer === false) return false;
    const tPos = truckController.getBody().position;
    const truckThreshold = recentPlayerActionTimer > 0 ? 32 : 16.5;
    if (Math.hypot(pos.x - tPos.x, pos.z - tPos.z) <= truckThreshold) {
      return true;
    }
    if (onFootPlayer.isActive()) {
      const fp = onFootPlayer.getWorldPosition();
      const footThreshold = recentPlayerActionTimer > 0 ? 22 : 11;
      if (Math.hypot(pos.x - fp.x, pos.z - fp.z) <= footThreshold) {
        return true;
      }
    }
    if (borrowedVehicle.isActive()) {
      const bp = borrowedVehicle.getWorldPosition();
      const carThreshold = recentPlayerActionTimer > 0 ? 28 : 15;
      if (Math.hypot(pos.x - bp.x, pos.z - bp.z) <= carThreshold) {
        return true;
      }
    }
    return false;
  }

  // Radiation, Stargate sickness, Wardrobe & Interior-Wheeled-Bin state
  let radiationLevel = 0;
  let stargateRadTimer = 0;
  let radDamageAccum = 0;
  let radVomitCooldown = 0;
  let hopperHasRadioactive = false;
  let activeWardrobeRoomLabel = 'Outfit Lockers';
  let carriedInteriorBin: {
    binId: string;
    kind: 'bin_red' | 'bin_yellow' | 'bin_green';
    exteriorEntity?: GrabbableEntity;
  } | null = null;

  function teleportFromInterior(pos: THREE.Vector3, yaw?: number): void {
    onFootPlayer.clearActivityPose();
    const exitingOutdoors = pos.y > -20;

    if (!exitingOutdoors) {
      // Entering an interior: if player is wheeling an exterior bin, carry it cleanly inside!
      const extBin = onFootPlayer.getWheeledBin();
      if (extBin) {
        onFootPlayer.releaseWheeledBin(new THREE.Vector3(0, -240, 0));
        extBin.mesh.visible = false;
        extBin.body.type = CANNON.Body.KINEMATIC;
        extBin.body.collisionFilterMask = 0;
        extBin.body.position.set(0, -240, 0);
        const binKind =
          extBin.kind === 'bin_red' || extBin.kind === 'bin_yellow' || extBin.kind === 'bin_green'
            ? extBin.kind
            : 'bin_green';
        carriedInteriorBin = { binId: extBin.id, kind: binKind, exteriorEntity: extBin };
      }
      onFootPlayer.teleportTo(pos, yaw, false);
    } else {
      // Exiting outdoors: if player is carrying a bin from inside (e.g. Cthulhu tank bin!), bring it straight out!
      onFootPlayer.teleportTo(pos, yaw, true);
      if (carriedInteriorBin) {
        const carried = carriedInteriorBin;
        carriedInteriorBin = null;
        const binSpawn = new THREE.Vector3(pos.x, Math.max(0.6, pos.y + 0.5), pos.z);
        let realBin: GrabbableEntity | null = carried.exteriorEntity ?? null;
        if (!realBin) {
          realBin =
            propsManager.releaseSpecialBinAt(carried.binId, binSpawn) ??
            propsManager.findBinById(carried.binId);
        } else {
          realBin.mesh.visible = true;
          realBin.body.type = CANNON.Body.DYNAMIC;
          realBin.body.position.set(binSpawn.x, binSpawn.y, binSpawn.z);
          realBin.body.wakeUp();
        }
        if (realBin) {
          onFootPlayer.attachWheeledBin(realBin);
          hud.showToast(`🗑️ Wheeled ${realBin.label} straight outside!`, 'cash');
        }
      }
    }
  }

  function chargeFine(amount: number, reason: string, popupPos?: THREE.Vector3): void {
    const res = applyFineOrDebt(saveData, amount);
    saveProgress(saveData);
    audio.playCompactorMaxed();
    if (popupPos) {
      spawnWorldPopup(
        res.addedToDebt > 0 ? `FINE -$${res.requested} (+DEBT!)` : `FINE -$${res.requested}!`,
        popupPos,
        'red'
      );
    }
    if (res.addedToDebt > 0) {
      hud.showToast(
        `🚨 ${reason}: -$${res.paidFromCash} cash + $${res.addedToDebt} DEBT (Total Debt: $${res.totalDebt})!`,
        'menace'
      );
    } else {
      hud.showToast(`🚨 ${reason}: -$${res.paidFromCash}!`, 'menace');
    }
  }

  function addDrunk(amount: number): void {
    if (amount <= 0) return;
    drunkLevel = Math.min(11, drunkLevel + amount);
    if (drunkLevel >= 10) {
      drunkLevel = 6.5;
      vomitTimer = 2.4;
      audio.playVomit();
      onFootPlayer.clearActivityPose();
      onFootPlayer.triggerVomit();
      spawnWorldPopup('🤮 BLEURGH!!', onFootPlayer.getWorldPosition(), 'green');
      hud.showToast('🤮 TOO MANY SCHOONERS!! You threw up everywhere!', 'menace');
    } else if (drunkLevel >= 7) {
      hud.showToast(`🍺 HAMMERED! (${Math.round(drunkLevel)}/10 drinks) — Careful not to spew!`, 'menace');
    } else if (drunkLevel >= 3) {
      hud.showToast(`🍺 Feeling tipsy... (${Math.round(drunkLevel)}/10 drinks)`, 'info');
    }
    onFootPlayer.setDrunkLevel(drunkLevel);
    truckController.setDrunkLevel(drunkLevel);
  }

  function buildInteriorActionContext(): InteriorActionContext {
    return {
      bankCash: saveData.bankCash,
      playerHp: onFootPlayer.getHp(),
      playerMaxHp: onFootPlayer.getMaxHp(),
      spendCash: (amount: number) => {
        if (saveData.bankCash < amount) return false;
        saveData.bankCash -= amount;
        saveProgress(saveData);
        return true;
      },
      addCash: (amount: number) => {
        if (amount <= 0) return;
        saveData.bankCash += Math.round(amount);
        saveProgress(saveData);
      },
      healPlayer: (amount: number) => onFootPlayer.heal(amount),
      refillStamina: (amount: number) => onFootPlayer.refillStamina(amount),
      adjustMenace: (delta: number) => adjustMenace(delta),
      clearPoliceAndMenace: () => {
        menace = 0;
        trafficManager.clearPolice();
        trafficManager.resetArrestTimers();
      },
      addDrunk: (amount: number) => addDrunk(amount),
      setJukeboxPlaying: (playing: boolean) => {
        audio.setJukeboxMusic(playing && !isPaused);
      },
      setActivityPose: (pose, anchorPos, anchorYaw, label) => {
        onFootPlayer.setActivityPose(pose, anchorPos, anchorYaw, label);
      },
      openDepotMenu: () => {
        depotModal = buildDepotModalData();
      },
      onEscapedJail: (method) => {
        audio.playCashRegister();
        const msg =
          method === 'keys'
            ? '🔑 SNATCHED THE KEYS! Holding cell unlocked — dash outside to your Bin Truck!'
            : method === 'vent'
              ? '🔩 ESCAPED THROUGH THE AIR VENT! Your Bin Truck is parked out front!'
              : '🧱 SMASHED THROUGH THE HOLDING CELL WALL! Run to your Bin Truck!';
        hud.showToast(msg, 'cash');
      },
      showToast: (text, variant = 'info') => hud.showToast(text, variant),
      spawnPopup: (text, pos, color = 'gold') => spawnWorldPopup(text, pos, color),
      playSound: (sfx) => {
        if (sfx === 'cash') audio.playCashRegister();
        else if (sfx === 'heal') audio.playHealGulp();
        else if (sfx === 'bell') audio.playTaxiBell();
        else if (sfx === 'crash') audio.playCrash('wood', 0.65);
        else if (sfx === 'punch') audio.playPunchHit();
        else if (sfx === 'gibberish') audio.playAngryGibberish(true);
        else if (sfx === 'arcade') audio.playComboChime(4);
        else if (sfx === 'jukebox') audio.playComboChime(6);
        else if (sfx === 'drink') audio.playDrinkGulp();
        else if (sfx === 'toilet') audio.playToiletFlush();
        else if (sfx === 'shower') audio.playShowerSplash();
        else if (sfx === 'cthulhu') audio.playCthulhuRoar();
      },
      triggerCameraShake: (strength, duration) => {
        truckController.triggerCameraShake(strength, duration);
      },
    };
  }

  // --- Gore VFX Manager (Strictly OFF by default; toggled in Settings / Pause Menu) ---
  const goreFx = new GoreEffectsManager(scene);
  goreFx.setEnabled(userSettings.bloodAndGore);

  // --- Radio Truck Sky-Drop Controller (Jail holding cell now lives inside Police Station interior!) ---

  const radioSkyDrop = new RadioSkyDropController(scene, world, {
    onDropCalled: (targetPos) => {
      audio.playYeetWhoosh();
      spawnWorldPopup('📡 INCOMING BIN TRUCK!', targetPos, 'cyan');
      hud.showToast('📡 RADIO CALL SENT — STAND CLEAR OF DROP ZONE!', 'info');
    },
    onDropImpact: (impactPos, crushedCount) => {
      recentPlayerActionTimer = Math.max(recentPlayerActionTimer, 4.5);
      audio.playExplosion();
      truckController.triggerCameraShake(0.85, 0.45);
      truckController.triggerHopperBounce(1.8);
      if (crushedCount > 0) {
        bumpChaosCombo();
        adjustMenace(Math.min(20, crushedCount * 5));
        spawnWorldPopup(`SKY-DROP CRUSH ×${crushedCount}!`, impactPos, 'red');
        hud.showToast(`💥 BIN TRUCK LANDED! Crushed ${crushedCount} target(s)!`, 'menace');
      } else {
        spawnWorldPopup('TOUCHDOWN!', impactPos, 'cyan');
      }
    },
  });

  // --- Truck, Mech & On-Foot Player Controllers ---
  truckController = new TruckController(
    scene,
    world,
    truckRig,
    initialTruckPos,
    initialTruckYaw,
    truckMaterial,
    {
      onAirtimeLanded: (airSeconds, pos) => {
        const c = bumpChaosCombo();
        adjustMenace(2);
        spawnWorldPopup(`BIG AIR ${airSeconds.toFixed(1)}s!${c >= 2 ? ` ×${c}` : ''}`, pos, 'cyan');
        hud.showToast(`BIG AIR! ${airSeconds.toFixed(1)}s Airtime!`, 'info');
      },
      onTruckDamaged: (damage, hp, maxHp) => {
        audio.playCrash('metal', Math.min(1, 0.35 + damage / 18));
        if (hp / maxHp < 0.45 && truckDamageToastCooldown <= 0) {
          truckDamageToastCooldown = 5.5;
          hud.showToast(
            `⚠ TRUCK DAMAGED (${Math.round(hp)}/${maxHp} HP) — Visit the Council Depot for repairs!`,
            'menace'
          );
        }
      },
      onTruckTotalled: () => {
        if (shiftEndedByCurfewOrWreck) return;
        shiftEndedByCurfewOrWreck = true;
        audio.playExplosion();
        truckController.triggerCameraShake(1.1, 0.65);
        hud.showToast(
          `💥 BIN TRUCK TOTALLED! -$${TOTALLED_TRUCK_FEE} Council Tow & Recovery Fee!`,
          'menace'
        );
        openEndOfShiftGarage(
          false,
          TOTALLED_TRUCK_FEE,
          'Bin Truck Totalled — Tow & Wreck Recovery Fee'
        );
      },
      onBloodyTireMark: (pos, yaw, opacity) => {
        goreFx.spawnBloodTireTrack(pos, yaw, 0.36, 0.96, opacity);
      },
    }
  );

  mechController = new BipedalMechController(scene, world, {
    onStomp: () => {
      audio.playMechStomp();
      truckController.triggerCameraShake(0.22, 0.16);
    },
    onSmashPunch: (pos) => {
      recentPlayerActionTimer = Math.max(recentPlayerActionTimer, 4.5);
      bumpChaosCombo();
      adjustMenace(6);
      audio.playCrash('car', 0.9);
      truckController.triggerCameraShake(0.45, 0.28);
      spawnWorldPopup('MECH SMASH!', pos, 'red');
    },
  });

  onFootPlayer = new OnFootPlayerController(scene, world, layout, propMaterial, {
    onPlayerHurt: (damage, newHp, source) => {
      audio.playProjectileHit();
      truckController.triggerCameraShake(0.28, 0.2);
      spawnWorldPopup(`-${damage} HP!`, onFootPlayer.getWorldPosition(), 'red');
      hud.showToast(`OUCH! ${source} hit you (-${damage} HP, ${newHp} left)! Visit the Servo for a Pie!`, 'menace');
    },
    onPlayerHospitalized: () => {
      audio.playCompactorMaxed();
      hud.showToast(
        `🏥 KNOCKED OUT! Shift Ended — -$${HOSPITAL_MEDICAL_BILL} Medical Bill!`,
        'menace'
      );
      openEndOfShiftGarage(false, HOSPITAL_MEDICAL_BILL, 'Hospitalized — Medical Bill');
    },
    onPunch: (hitPos, forwardDir, damage, knockback) => {
      audio.playGrabClank();
      if (interiorManager.isInside()) {
        const res = interiorManager.handlePunchInside(
          hitPos,
          forwardDir,
          damage,
          knockback,
          buildInteriorActionContext()
        );
        if (res.hitProp || res.hitNpc) {
          truckController.triggerCameraShake(0.22, 0.14);
        }
        return;
      }
      recentPlayerActionTimer = Math.max(recentPlayerActionTimer, 3.0);
      const destructPunchRes = destructiblesManager.applyPlayerPunch(hitPos, forwardDir, damage);
      if (destructPunchRes.hitFuelPump && !destructPunchRes.explodedFuelPump && destructPunchRes.hitPos) {
        audio.playCrash('metal', 0.65);
        truckController.triggerCameraShake(0.22, 0.14);
        spawnWorldPopup(
          `⛽ FUEL LEAK! (${destructPunchRes.pumpHitsLeft} left)`,
          destructPunchRes.hitPos,
          'gold'
        );
        hud.showToast(
          `⚠️ Fuel pump damaged! (${destructPunchRes.pumpHitsLeft} more hit${destructPunchRes.pumpHitsLeft === 1 ? '' : 's'} until BOOM!)`,
          'menace'
        );
      } else if (destructPunchRes.smashedFence) {
        truckController.triggerCameraShake(0.18, 0.14);
      }
      const area51PunchRes = area51Manager.applyPlayerPunch(hitPos, forwardDir, damage, knockback);
      if (area51PunchRes.hitCount > 0) {
        audio.playPunchHit();
        audio.playAlienChatter();
        truckController.triggerCameraShake(0.22, 0.14);
        adjustMenace(4);
        spawnWorldPopup(
          area51PunchRes.koCount > 0 ? 'ALIEN K.O.! 👽' : `WHACK! -${damage}`,
          hitPos,
          'cyan'
        );
      }
      const tipPunchRes = tipWorkers.applyPlayerPunch(hitPos, forwardDir, damage, knockback);
      if (tipPunchRes.hitCount > 0) {
        audio.playPunchHit();
        truckController.triggerCameraShake(0.2, 0.14);
        spawnWorldPopup(
          tipPunchRes.koCount > 0 ? 'SICKIE TIME! 😴' : 'GOOD BANTER! 😄',
          hitPos,
          'gold'
        );
      }
      const punchRes = localsManager.applyPlayerPunch(hitPos, forwardDir, damage, knockback);
      if (punchRes.hitCount > 0) {
        audio.playPunchHit();
        truckController.triggerCameraShake(0.24, 0.16);
        if (goreFx.isEnabled()) {
          goreFx.spawnBloodBurst(hitPos, punchRes.koCount > 0 ? 18 : 9, 4.8);
          if (punchRes.koCount > 0) {
            goreFx.spawnRoadBloodSplat(hitPos, 0.95);
            audio.playGoreSquish(0.7);
          }
        }
        spawnWorldPopup(
          punchRes.koCount > 0 ? 'K.O.!! 💫' : `WHACK! -${damage}`,
          hitPos,
          punchRes.koCount > 0 ? 'cyan' : 'gold'
        );
        if (punchRes.policeHitCount > 0) {
          trafficManager.applyPlayerShoveBreakaway(punchRes.policeHitCount);
          adjustMenace(4);
        }
      }
    },
  });

  const flyableUfo = new FlyableUfoController(scene, layout, {
    onBeamBlast: (groundPos, _radius) => {
      audio.playBeamUp();
      bumpChaosCombo();
      adjustMenace(5);
      spawnWorldPopup('🛸 TRACTOR BEAM!', groundPos, 'cyan');
    },
    onBeamUpEntity: (entity) => {
      audio.playAlienChatter();
      spawnWorldPopup(`🛸 BEAMED UP ${entity.label.toUpperCase()}!`, new THREE.Vector3(entity.body.position.x, entity.body.position.y + 1.2, entity.body.position.z), 'cyan');
    },
    onCargoAbducted: (entity, cargoFill, cargoCount) => {
      audio.playCashRegister();
      if (entity.isBin && propsManager.markBinCollectedExternally(entity)) {
        binsEmptied += 1;
        adjustMenace(-4);
        incrementObjective('empty_bins', 1);
        hud.showToast(
          `🛸 UFO ABDUCTED ${entity.label.toUpperCase()}! (${binsEmptied}/${totalTownBins} bins • Bay ${Math.round(cargoFill)}%)`,
          'cash'
        );
      } else {
        hud.showToast(
          `🛸 STORED ${entity.label.toUpperCase()} IN ABDUCTION BAY! (${Math.round(cargoFill)}% • ${cargoCount} items)`,
          'info'
        );
      }
    },
    onCargoEjected: (ejectPos, count) => {
      audio.playRubbishSpill();
      truckController.triggerCameraShake(0.35, 0.22);
      spawnWorldPopup(`🛸 EJECTED ×${count}!`, ejectPos, 'gold');
      hud.showToast(`🛸 EJECTED ${count} ITEM(S) FROM UFO ABDUCTION BAY!`, 'menace');
    },
    onCargoFull: () => {
      audio.playCompactorMaxed();
      hud.showToast('🛸 ABDUCTION BAY FULL (100%)! Press [Shift+Q] / [LB+X] to eject!', 'info');
    },
    onBoarded: () => {
      audio.playAlienChatter();
      hud.showToast(
        '🛸 FLYABLE UFO BOARDED! [WASD] Fly • [Space] Up • [C] Down • [F] Tractor Beam Collect • [Shift+Q/LB+X] Eject • [G] Land!',
        'cash'
      );
    },
    onExited: () => {
      hud.showToast('🦺 Landed UFO! Walk up & press [G] anytime to fly again!', 'info');
    },
    onLandingComplete: (landPos) => {
      onFootPlayer.enterOnFoot(landPos, new THREE.Vector3(1, 0, 0));
      onFootPlayer.teleportTo(new THREE.Vector3(landPos.x, Math.max(0.2, landPos.y), landPos.z));
      audio.setUfoHum(0);
    },
    onHonk: () => {
      audio.playAlienChatter();
    },
  }, world);

  const borrowedVehicle = new BorrowedVehicleController(scene, {
    onBloodyTireMark: (pos, yaw) => {
      goreFx.spawnBloodTireTrack(pos, yaw, 0.28, 0.88, 0.85);
    },
    onVehicleDamaged: (damage, hp, maxHp, source) => {
      audio.playCrash('car', Math.min(1, 0.35 + damage / 14));
      if (hp / maxHp < 0.45 && carDamageToastCooldown <= 0) {
        carDamageToastCooldown = 4.5;
        hud.showToast(
          `⚠ ${borrowedVehicle.getVehicleLabel()} smoking (${Math.round(hp)}/${maxHp} HP) — ${source}!`,
          'menace'
        );
      }
    },
    onVehicleDestroyed: (label, exitPos) => {
      trafficManager.releasePlayerVehicle();
      audio.playExplosion();
      truckController.triggerCameraShake(0.65, 0.38);
      onFootPlayer.enterOnFoot(exitPos, new THREE.Vector3(0, 0, 0));
      onFootPlayer.teleportTo(new THREE.Vector3(exitPos.x, Math.max(0.2, exitPos.y), exitPos.z));
      spawnWorldPopup('CAR WRECKED! 💥', exitPos, 'red');
      hud.showToast(
        `💥 ${label.toUpperCase()} BROKE DOWN! Bailed out on foot — steal another car or return to your Bin Truck!`,
        'menace'
      );
    },
  });

  const area51Manager = new Area51Manager(scene, world, layout, propMaterial, {
    onLaserZap: (pos, isOnFoot) => {
      audio.playLaserZap();
      truckController.triggerCameraShake(0.45, 0.28);
      adjustMenace(6);
      spawnWorldPopup('⚡ LASER ZAP!', pos, 'red');
      if (isOnFoot && onFootPlayer.isActive() && !interiorManager.isInside()) {
        onFootPlayer.takeDamage(20, 'Security Laser Gate');
      } else if (!onFootPlayer.isActive() && !mechController.isActive() && !borrowedVehicle.isActive()) {
        truckController.takeDamage(14, 'Security Laser Gate');
        truckController.triggerHopperBounce(0.95);
      }
      hud.showToast('⚡ ZAPPED BY LASER SECURITY GATE! Time the gap or smash a pylon!', 'menace');
    },
    onGateDisabled: (pos) => {
      audio.playCrash('metal', 0.9);
      audio.playLaserZap();
      truckController.triggerCameraShake(0.55, 0.35);
      bumpChaosCombo();
      adjustMenace(10);
      spawnWorldPopup('⚡ LASER GATE BUSTED!', pos, 'cyan');
      hud.showToast('💥 LASER GATE SHORT-CIRCUITED! Road clear!', 'cash');
    },
    onBarrelRupture: (pos, causedByPlayer) => {
      audio.playBarrelSplash();
      if (!isPlayerResponsibleAt(pos, causedByPlayer)) return;
      bumpChaosCombo();
      adjustMenace(4);
      spawnWorldPopup('☢️ OOZE SPILL!', pos, 'green');
    },
    onAlienSpeak: (_bubble, isPanic) => {
      if (isPanic) audio.playAlienChatter();
    },
    onUfoBumped: (pos) => {
      audio.playAlienChatter();
      truckController.triggerCameraShake(0.28, 0.18);
      spawnWorldPopup('🛸 UFO BUMP!', pos, 'cyan');
    },
    onCheckpointOpened: () => {
      audio.playTaxiBell();
      hud.showToast('🚧 CHECKPOINT GATE RAISED! Omega Bin Truck Clearance Verified!', 'cash');
    },
    onPortalTeleport: (destPos, _destYaw, destGateId) => {
      audio.playPortalWhoosh();
      truckController.triggerCameraShake(0.55, 0.35);
      // Stargate Radiation Sickness spike (wears off after ~7.5 seconds; Hazmat Suit grants immunity!)
      stargateRadTimer = 7.5;
      radiationLevel = Math.max(radiationLevel, 90);
      if (!onFootPlayer.isRadiationImmune()) {
        vomitTimer = 2.4;
        audio.playVomit();
        onFootPlayer.triggerVomit();
        hud.showToast('☢️🤮 STARGATE RADIATION SICKNESS! Wears off in ~7s (Hazmat Suit blocks this!)', 'menace');
      }
      if (destGateId === 'B') {
        spawnWorldPopup('🪐 PLANET XENON-9!', destPos, 'cyan');
        hud.showToast('🪐 WARPED TO PLANET XENON-9! Collect alien bins, smuggle aliens home, & hunt hidden UFO Blueprints!', 'cash');
      } else {
        spawnWorldPopup('🌀 SECTOR 51 — HANGAR 51!', destPos, 'cyan');
        hud.showToast('🏜️ RETURNED TO SECTOR 51 — HANGAR 51!', 'info');
      }
    },
    onGarbageBinConsumed: (binEntity) => {
      if (propsManager.markBinCollectedExternally(binEntity)) {
        binsEmptied += 1;
        adjustMenace(-4);
        incrementObjective('empty_bins', 1);
        hud.showToast(
          `🔥 HELIO-VORTEX CONSUMED ${binEntity.label.toUpperCase()}! (${binsEmptied}/${totalTownBins} bins collected!)`,
          'cash'
        );
      }
    },
    onFuelBayEmpty: () => {
      audio.playCompactorMaxed();
      hud.showToast('🗑️ FUEL BAY EMPTY! Walk up to a full wheelie bin, press [V]/[Y] to wheel it into the Fuel Bay!', 'info');
    },
    onSafeMelted: (pos) => {
      audio.playMetalMelt();
      truckController.triggerCameraShake(0.5, 0.3);
      spawnWorldPopup('🔥 SAFE MELTED!!', pos, 'gold');
      hud.showToast('🔥 LOCKED SAFE MELTED DOWN! Grab the undamaged Solar-Lance Blueprints [E]!', 'cash');
    },
    onStealUfoBlueprints: (pos) => {
      saveData.ufoTractorBlueprintsStolen = true;
      saveProgress(saveData);
      audio.playCashRegister();
      adjustMenace(15);
      spawnWorldPopup('🛸 UFO BLUEPRINTS STOLEN!', pos, 'cyan');
      hud.showToast(
        '🛸 FOUND HIDDEN UFO TRACTOR-BEAM BLUEPRINTS! Graviton Tractor Beam unlocked at the Depot!',
        'cash'
      );
    },
    onEnergyBeamHit: (pos, isOnFoot) => {
      audio.playLaserZap();
      truckController.triggerCameraShake(0.6, 0.35);
      adjustMenace(8);
      spawnWorldPopup('🔥⚡ SUPERHEATED BEAM!', pos, 'red');
      if (isOnFoot && onFootPlayer.isActive() && !interiorManager.isInside()) {
        onFootPlayer.takeDamage(25, 'Experimental Energy Beam');
      } else if (!onFootPlayer.isActive() && !mechController.isActive() && !borrowedVehicle.isActive() && !flyableUfo.isActive()) {
        truckController.takeDamage(18, 'Experimental Energy Beam');
      }
    },
    onEnergyWeaponOvercharge: (pos) => {
      audio.playLaserZap();
      truckController.triggerCameraShake(0.7, 0.45);
      adjustMenace(22);
      spawnWorldPopup('🔥 OVERCHARGE!!', pos, 'red');
      hud.showToast('🔥⚡ ENERGY WEAPON OVERCHARGED! Turret out of control — WATCH OUT FOR FIRE!!', 'menace');
    },
    onEnergyTargetShattered: (pos) => {
      audio.playExplosion();
      truckController.triggerCameraShake(0.65, 0.38);
      bumpChaosCombo();
      spawnWorldPopup('💥 SHIELD SHATTERED!', pos, 'gold');
    },
    onFireIgnite: (pos, radius) => {
      localsManager.igniteLocalsNear(pos, radius);
      sideJobsManager.ignitePassengersNear(pos, radius);
    },
    onStealEnergyWeaponTech: (pos) => {
      saveData.energyWeaponTechStolen = true;
      saveProgress(saveData);
      audio.playCashRegister();
      adjustMenace(16);
      spawnWorldPopup('⚡ WEAPON TECH STOLEN!', pos, 'gold');
      hud.showToast(
        '⚡ STOLE ENERGY WEAPON CORE TECH! Saved for future Energy Beam Arm upgrade!',
        'cash'
      );
    },
    onActivateBlackHoleGenerator: (pos) => {
      blackHole.spawnLooseAt(pos);
      audio.playBlackHoleSpawn();
      truckController.triggerCameraShake(0.95, 0.55);
      adjustMenace(35);
      spawnWorldPopup('🕳️ BLACK HOLE UNLEASHED!!', pos, 'red');
      hud.showToast('🕳️ EXPERIMENTAL BLACK HOLE GENERATOR ACTIVATED! RUN FOR YOUR LIFE!!', 'menace');
    },
    onStealBlueprints: (pos) => {
      saveData.singularityBlueprintsStolen = true;
      saveProgress(saveData);
      audio.playCashRegister();
      adjustMenace(18);
      spawnWorldPopup('📄 BLUEPRINTS STOLEN!', pos, 'gold');
      hud.showToast(
        '📄 STOLE SINGULARITY COMPACTOR BLUEPRINTS! Tier 3 Compactor unlocked at the Depot!',
        'cash'
      );
    },
    onSecurityProjectileHit: (_pos, damage, isOnFoot, weaponLabel) => {
      audio.playProjectileHit();
      truckController.triggerCameraShake(0.28, 0.18);
      if (isOnFoot && onFootPlayer.isActive() && !interiorManager.isInside()) {
        onFootPlayer.takeDamage(damage, weaponLabel);
      } else if (!onFootPlayer.isActive() && !mechController.isActive() && !borrowedVehicle.isActive() && !flyableUfo.isActive()) {
        truckController.takeDamage(Math.max(4, Math.round(damage * 0.6)), weaponLabel);
      }
    },
  });
  area51Manager.setBlueprintsStolen(Boolean(saveData.singularityBlueprintsStolen));
  area51Manager.setEnergyWeaponTechStolen(Boolean(saveData.energyWeaponTechStolen));
  area51Manager.setUfoBlueprintsStolen(Boolean(saveData.ufoTractorBlueprintsStolen));

  const tipWorkers = new TipWorkersManager(scene, world, layout, propMaterial, {
    onWorkerSpeak: () => {
      audio.playAngryGibberish(false);
    },
    onWorkerGrabbed: (entity) => {
      hud.showToast(`😄 Picked up ${entity.label} — they think it's a top prank!`, 'info');
    },
    onWorkerHoppered: (entity) => {
      hud.showToast(`😄 ${entity.label} is laughing it up in the hopper! (0 Menace)`, 'info');
    },
  });

  // --- World Managers ---
  const stolenPropIds = new Set<string>();
  const tippedBinIds = new Set<string>();
  const dynamicGrabbables: GrabbableEntity[] = [];
  let projectileToastCooldown = 0;

  const localsManager = new LocalsManager(scene, world, layout, propMaterial, {
    onLocalSpeak: (_bubble, isPanic) => {
      audio.playAngryGibberish(isPanic);
    },
    onLocalGrabbed: (entity) => {
      adjustMenace(entity.kind === 'police_officer' ? 10 : 5);
      hud.showToast(`GRABBED ${entity.label.toUpperCase()}!`, 'menace');
      audio.playAngryGibberish(true);
    },
    onLocalHoppered: (entity) => {
      const isCop = entity.kind === 'police_officer';
      bumpChaosCombo();
      adjustMenace(isCop ? 18 : 14);
      incrementObjective('bin_locals', 1);
      const p = truckController.getBody().position;
      spawnWorldPopup(
        isCop ? 'COP BINNED!' : 'LOCAL BINNED!',
        new THREE.Vector3(p.x, p.y + 1.2, p.z),
        'red'
      );
      hud.showToast(
        isCop ? `🚨 MENACE! ${entity.label} Binned!` : `MENACE! ${entity.label} Binned!`,
        'menace'
      );
      audio.playAngryGibberish(true);
    },
    onProjectileHitTruck: (pos, damageBounce) => {
      audio.playProjectileHit();
      truckController.triggerHopperBounce(damageBounce);
      truckController.triggerCameraShake(0.24, 0.22);
      truckController.takeDamage(3, 'Thrown Rock');
      spawnWorldPopup('BONK!', pos, 'red');
      if (projectileToastCooldown <= 0) {
        projectileToastCooldown = 3.0;
        hud.showToast('BONK! Angry local hurled rubbish at the truck!', 'info');
      }
    },
    onAttackPlayer: (damage, attackerLabel) => {
      if (onFootPlayer.isActive() && !interiorManager.isInside()) {
        onFootPlayer.takeDamage(damage, attackerLabel);
      }
    },
    onSecurityFireWeapon: (origin, targetPos, weapon) => {
      area51Manager.spawnSecurityProjectile(origin, targetPos, weapon);
      audio.playPlasmaShot();
    },
    onCouncilReportStarted: (witnessLabel) => {
      audio.playPhoneRing();
      hud.showToast(
        `📞 ${witnessLabel.toUpperCase()} IS CALLING THE COUNCIL! Stop them or Bribe ($${WITNESS_BRIBE_COST})!`,
        'menace'
      );
    },
    onCouncilReportCompleted: (fineAmount, witnessLabel, pos) => {
      chargeFine(fineAmount, `${witnessLabel} reported your illegal dump! COUNCIL FINE`, pos);
    },
    onCouncilReportCancelled: (reason, witnessLabel) => {
      hud.showToast(
        `✓ Silenced ${witnessLabel} (${reason}) — Council call cancelled!`,
        'cash'
      );
    },
    onOfficerKnockedOut: (entityId, pos) => {
      trafficManager.notifyOfficerIncapacitated(entityId);
      spawnWorldPopup('OFFICER K.O.! 💫', pos, 'cyan');
      hud.showToast('🥊 POLICE OFFICER KNOCKED OUT!', 'menace');
    },
    onLocalRunOver: (pos, _entity, byTruck, impactSpeed) => {
      if (!goreFx.isEnabled()) return;
      goreFx.spawnBloodBurst(pos, Math.min(28, 10 + Math.round(impactSpeed * 1.4)), 5.8);
      goreFx.spawnRoadBloodSplat(pos, 1.15);
      audio.playGoreSquish(0.85);
      if (byTruck) {
        truckController.triggerBloodyTires(4.8);
      } else if (borrowedVehicle.isActive()) {
        borrowedVehicle.triggerBloodyTires(4.8);
      }
    },
  });

  const sideJobsManager = new SideJobsManager(scene, world, layout, propMaterial, {
    onPassengerSpeak: (_bubble, isPanic) => {
      audio.playAngryGibberish(isPanic);
    },
    onPassengerPickedUp: (entity) => {
      if (entity.kind === 'school_child') {
        hud.showToast('SCHOOL KID LOADED! Drop at Sunnyvale School (Yellow) & Honk [H]!', 'info');
      } else if (entity.kind === 'patient') {
        hud.showToast('PATIENT LOADED! Rush to Suburb Hospital (+) & Honk [H]!', 'info');
      } else if (entity.kind === 'swimmer') {
        hud.showToast('🛟 SWIMMER SCOOPED! Drop at the Lifeguard Safe Beach Zone & Honk [H]!', 'info');
      } else if (entity.kind === 'taxi_passenger') {
        const destLabel =
          (entity.mesh.userData?.taxiDestinationLabel as string | undefined) ?? 'their stop';
        hud.showToast(`🚕 TAXI FARE LOADED! Drive to ${destLabel} & Honk [H]!`, 'info');
      } else if (entity.kind === 'stranded_skier') {
        hud.showToast(
          '⛑️ STRANDED SKIER LOADED! Haul them to Ski Patrol First Aid & Honk [H]!',
          'info'
        );
      } else if (entity.kind === 'vip_skier') {
        const destLabel =
          (entity.mesh.userData?.vipDestinationLabel as string | undefined) ?? 'Summit Lodge';
        const liftTip =
          entity.mesh.userData?.vipDestination === 'summit'
            ? ' (Grab the Ski Lift chair to ride up!)'
            : '';
        hud.showToast(`☕ VIP SKIER LOADED! Drop at ${destLabel} & Honk [H]!${liftTip}`, 'info');
      } else if (entity.kind === 'roswell_alien') {
        audio.playAlienChatter();
        hud.showToast(
          '👽 ROSWELL GREY LOADED! Smuggle to the Secret UFO Launch Pad (🛸) & Honk [H]!',
          'info'
        );
      } else if (entity.kind === 'hazmat_scientist') {
        hud.showToast(
          '☢️ HAZMAT SCIENTIST LOADED! Rush to the Bio-Lab Containment Bunker (☢️) & Honk [H]!',
          'info'
        );
      } else if (entity.kind === 'conspiracy_nutter') {
        hud.showToast(
          '🕵️ CONSPIRACY NUTTER LOADED! Secret Drop behind Hangar 18 (+$220) OR Snitch at Base Security (+$120, -25 Menace) & Honk [H]!',
          'info'
        );
      }
    },
  });

  const alpineManager = new AlpineResortManager(scene, world, layout, propMaterial, {
    onSnowmanSmashed: (pos) => {
      audio.playSnowCrunch();
      if (!isPlayerResponsibleAt(pos, true)) return;
      bumpChaosCombo();
      adjustMenace(3);
      spawnWorldPopup('SNOWMAN SMASH! ☃️', pos, 'cyan');
    },
    onSlopePropSmashed: (kind, pos) => {
      audio.playCrash(kind === 'log' ? 'wood' : 'metal', kind === 'fence' ? 0.72 : 0.55);
      truckController.triggerCameraShake(kind === 'log' ? 0.34 : 0.2, 0.18);
      if (isPlayerResponsibleAt(pos, true) && kind === 'fence') {
        bumpChaosCombo();
        spawnWorldPopup('FENCE CRASH! ⛷️', pos, 'gold');
      }
    },
    onSkierSpeak: (_bubble, isPanic) => {
      audio.playAngryGibberish(isPanic);
    },
    onSkierHit: (_entity, pos, causedByPlayer) => {
      if (!isPlayerResponsibleAt(pos, causedByPlayer)) return;
      bumpChaosCombo();
      adjustMenace(6);
      audio.playSnowCrunch();
      if (goreFx.isEnabled()) {
        goreFx.spawnBloodBurst(pos, 18, 5.8);
        goreFx.spawnRoadBloodSplat(pos, 1.1);
        audio.playGoreSquish(0.85);
        if (borrowedVehicle.isActive()) {
          borrowedVehicle.triggerBloodyTires(4.6);
        } else {
          truckController.triggerBloodyTires(4.6);
        }
      }
      spawnWorldPopup('YARD SALE!! ⛷️', pos, 'red');
    },
    onSnowbankSlow: () => {
      audio.playSnowCrunch();
      hud.showToast('❄️ Bogged in a deep snowbank! Hit Turbo Boost [F] to blast out!', 'info');
    },
    onSkiLiftSummitReached: (pos) => {
      armSystem.setSkiLiftRideAnchor(null);
      audio.playSkiLiftClank();
      audio.playCashRegister();
      spawnWorldPopup('🏔️ SUMMIT REACHED!', pos, 'gold');
      hud.showToast(
        '🏔️ ARRIVED AT THE SUMMIT! Drop VIPs at the Après-Ski Lodge or bomb down the slopes!',
        'cash'
      );
    },
    onSkiLiftReleased: (pos, midSlope) => {
      armSystem.setSkiLiftRideAnchor(null);
      audio.playSkiLiftClank();
      if (midSlope) {
        spawnWorldPopup('LIFT DROP!! 🚡', pos, 'cyan');
        hud.showToast('🚡 Released from Ski Lift mid-slope! Hang on!', 'info');
      }
    },
  });

  const cyclistsManager = new CyclistsManager(scene, world, layout, propMaterial, {
    onCyclistSpeak: (_bubble, isPanic) => {
      audio.playAngryGibberish(isPanic);
    },
    onCyclistHit: (entity, causedByPlayer) => {
      const cPos = new THREE.Vector3(entity.body.position.x, entity.body.position.y, entity.body.position.z);
      if (!isPlayerResponsibleAt(cPos, causedByPlayer)) return;
      bumpChaosCombo();
      adjustMenace(5);
      audio.playBinClatter(0.8);
      if (goreFx.isEnabled()) {
        goreFx.spawnBloodBurst(cPos, 16, 5.5);
        goreFx.spawnRoadBloodSplat(cPos, 1.05);
        audio.playGoreSquish(0.8);
        if (borrowedVehicle.isActive()) {
          borrowedVehicle.triggerBloodyTires(4.5);
        } else {
          truckController.triggerBloodyTires(4.5);
        }
      }
      spawnWorldPopup('PELOTON SCATTER!', cPos, 'red');
    },
    onCyclistHoppered: (entity) => {
      bumpChaosCombo();
      adjustMenace(10);
      hud.showToast(`${entity.label} Binned! +10 MENACE`, 'menace');
    },
  });

  const propsManager = new PropsManager(scene, world, layout, propMaterial, {
    onBinTipped: (entity, causedByPlayer) => {
      const bPos = new THREE.Vector3(
        entity.body.position.x,
        entity.body.position.y,
        entity.body.position.z
      );
      if (!isPlayerResponsibleAt(bPos, causedByPlayer)) return;
      if (tippedBinIds.has(entity.id)) return;
      tippedBinIds.add(entity.id);
      adjustMenace(4);
      bumpChaosCombo();
      incrementObjective('knock_bins', 1);
      spawnWorldPopup('BIN SPILLED!', bPos, 'red');
      hud.showToast(`+4 MENACE! ${entity.label} Spilled!`, 'menace');
      const truckPos = truckController.getBody().position;
      localsManager.notifyDisturbance(
        entity.homeHouseIndex,
        'bin_tipped',
        new THREE.Vector3(truckPos.x, truckPos.y, truckPos.z)
      );
    },
    onPropStolen: (entity) => {
      if (stolenPropIds.has(entity.id)) return;
      stolenPropIds.add(entity.id);
      adjustMenace(3);
      if (entity.kind === 'gnome') {
        incrementObjective('steal_gnomes', 1);
        hud.showToast('GNOME PINCHED! +3 MENACE', 'menace');
      } else {
        hud.showToast(`PINCHED ${entity.label.toUpperCase()}!`, 'menace');
      }
      const truckPos = truckController.getBody().position;
      localsManager.notifyDisturbance(
        entity.homeHouseIndex,
        'prop_stolen',
        new THREE.Vector3(truckPos.x, truckPos.y, truckPos.z)
      );
    },
    onRubbishSpilled: () => {
      audio.playRubbishSpill();
    },
    onClatter: (intensity) => {
      audio.playBinClatter(intensity);
    },
  });

  const binGrabbables = propsManager.getGrabbables().filter((g) => g.isBin);
  totalTownBins = binGrabbables.length;
  const binObj = objectives.find((o) => o.id === 'empty_bins');
  if (binObj) {
    binObj.target = totalTownBins;
    binObj.label = `Collect All ${totalTownBins} Town Bins`;
  }

  const specialsManager = new SuburbanSpecialsManager(scene, world, layout, propMaterial, {
    onHydrantErupt: (pos, causedByPlayer) => {
      audio.playHydrantGeyser();
      if (!isPlayerResponsibleAt(pos, causedByPlayer)) return;
      bumpChaosCombo();
      adjustMenace(5);
      truckController.triggerCameraShake(0.35, 0.28);
      spawnWorldPopup('GEYSER!', pos, 'cyan');
      hud.showToast('HYDRANT BUSTED! +5 MENACE', 'menace');
    },
    onHydrantLaunch: (pos) => {
      audio.playHydrantGeyser();
      spawnWorldPopup('SPLASH LAUNCH!', pos, 'cyan');
    },
    onTrampolineBoing: (pos, isTruck) => {
      audio.playTrampolineBoing();
      if (isTruck) {
        truckController.triggerCameraShake(0.3, 0.22);
        bumpChaosCombo();
        spawnWorldPopup('BOING!', pos, 'cyan');
      } else {
        spawnWorldPopup('BOING!', pos, 'green');
      }
    },
    onBbqExplode: (pos, causedByPlayer) => {
      audio.playExplosion();
      const bp = truckController.getBody().position;
      if (Math.hypot(bp.x - pos.x, bp.z - pos.z) < 9.5) {
        truckController.takeDamage(14, 'Explosion');
      }
      if (borrowedVehicle.isActive()) {
        const cp = borrowedVehicle.getWorldPosition();
        if (Math.hypot(cp.x - pos.x, cp.z - pos.z) < 9.5) {
          borrowedVehicle.takeDamage(18, 'Explosion');
        }
      }
      if (!isPlayerResponsibleAt(pos, causedByPlayer)) return;
      bumpChaosCombo();
      adjustMenace(10);
      truckController.triggerCameraShake(0.75, 0.45);
      truckController.triggerHopperBounce(1.3);
      spawnWorldPopup('KABOOM!', pos, 'red');
      hud.showToast('BBQ KABOOM! +10 MENACE', 'menace');
    },
    onIbisSquawk: () => {
      audio.playIbisSquawk();
    },
    onIbisHoppered: () => {
      bumpChaosCombo();
      adjustMenace(6);
      audio.playIbisSquawk();
      const p = truckController.getBody().position;
      spawnWorldPopup('BIN CHICKEN!', new THREE.Vector3(p.x, p.y + 1.4, p.z), 'gold');
      hud.showToast('BIN CHICKEN WRANGLER! +6 MENACE', 'menace');
    },
    onDuckQuack: () => {
      audio.playDuckQuack();
    },
    onDuckHoppered: () => {
      bumpChaosCombo();
      adjustMenace(6);
      audio.playDuckQuack();
      const p = truckController.getBody().position;
      spawnWorldPopup('QUACK! DUCK BINNED!', new THREE.Vector3(p.x, p.y + 1.4, p.z), 'gold');
      hud.showToast('POND DUCK BINNED! +6 MENACE', 'menace');
    },
    onWaterSplash: () => {
      audio.playWaterSplash();
    },
    onShallowLimitHit: () => {
      hud.showToast(
        '🤿 Too deep! Unlock Amphibious Mode ($480) in the Garage to drive underwater!',
        'info'
      );
    },
    onSandTrapSlow: () => {
      hud.showToast('🏖️ Bogged in soft beach sand! Hit Boost [Shift] to power out!', 'info');
    },
  });

  const destructiblesManager = new DestructiblesManager(
    scene,
    world,
    layout,
    propMaterial,
    {
      onDestroyed: (kind, pos, houseIndex, causedByPlayer = true) => {
        if (!isPlayerResponsibleAt(pos, causedByPlayer)) return;
        bumpChaosCombo();
        incrementObjective('wreck_stuff', 1);
        if (kind === 'fence') {
          adjustMenace(2);
          spawnWorldPopup('FENCE SMASH!', pos, 'gold');
        } else if (kind === 'lamp') {
          adjustMenace(4);
          truckController.triggerCameraShake(0.28, 0.22);
          spawnWorldPopup('LAMP SNAPPED!', pos, 'gold');
          hud.showToast('LAMP POST SNAPPED! +4 MENACE', 'menace');
        } else if (kind === 'tree') {
          adjustMenace(4);
          truckController.triggerCameraShake(0.35, 0.26);
          spawnWorldPopup('TIMBER!', pos, 'green');
          hud.showToast('TIMBER! TREE FELLED! +4 MENACE', 'menace');
        } else if (kind === 'house') {
          adjustMenace(15);
          truckController.triggerCameraShake(0.85, 0.52);
          spawnWorldPopup('HOUSE DEMOLISHED!', pos, 'red');
          hud.showToast('HOUSE DEMOLISHED! +15 MENACE', 'menace');
        } else if (kind === 'fuel_pump') {
          adjustMenace(12);
          truckController.triggerCameraShake(0.95, 0.55);
          spawnWorldPopup('⛽ FUEL PUMP BOOM!!', pos, 'red');
          hud.showToast('💥 SERVO FUEL PUMP EXPLODED! +12 MENACE!', 'menace');
        }
        if (houseIndex !== undefined) {
          const p = truckController.getBody().position;
          localsManager.notifyDisturbance(
            houseIndex,
            'lawn_driven',
            new THREE.Vector3(p.x, p.y, p.z)
          );
        }
      },
      onHouseDamaged: (houseIndex, _pos, collapsed, causedByPlayer = true) => {
        if (!causedByPlayer) return;
        truckController.triggerHopperBounce(collapsed ? 1.45 : 0.8);
        truckController.triggerCameraShake(collapsed ? 0.85 : 0.42, collapsed ? 0.5 : 0.28);
        if (collapsed && !onFootPlayer.isActive() && !mechController.isActive() && !borrowedVehicle.isActive()) {
          truckController.takeDamage(8, 'Falling Rubble');
        }
        const p = truckController.getBody().position;
        localsManager.notifyDisturbance(houseIndex, 'lawn_driven', new THREE.Vector3(p.x, p.y, p.z));
      },
      onHouseInteriorRevealed: (houseIndex, interiorPos) => {
        const p = truckController.getBody().position;
        const truckPos = new THREE.Vector3(p.x, p.y, p.z);
        const quote =
          INTERIOR_OCCUPANT_QUOTES[houseIndex % INTERIOR_OCCUPANT_QUOTES.length];
        const resident = localsManager.spawnAngryLocal(
          interiorPos.clone().add(new THREE.Vector3(0.6, 0.2, 0.4)),
          {
            label: 'Startled Resident',
            quote,
            truckPos,
            houseIndex,
          }
        );
        dynamicGrabbables.push(resident);
      },
      onCrashImpact: (kind, intensity) => {
        audio.playCrash(kind, intensity);
      },
      onExplosion: (pos, causedByPlayer = true) => {
        audio.playExplosion();
        truckController.triggerCameraShake(0.9, 0.5);
        truckController.triggerHopperBounce(1.3);
        // Alert & anger nearby neighbourhood residents within 30m of the blast!
        for (const house of layout.houses) {
          const hdx = house.housePos.x - pos.x;
          const hdz = house.housePos.z - pos.z;
          if (hdx * hdx + hdz * hdz < 30 * 30) {
            localsManager.notifyDisturbance(house.index, 'lawn_driven', pos);
          }
        }
        if (onFootPlayer.isActive() && !interiorManager.isInside()) {
          const fp = onFootPlayer.getWorldPosition();
          const fdx = fp.x - pos.x;
          const fdz = fp.z - pos.z;
          const fDist = Math.hypot(fdx, fdz);
          if (fDist < 7.8) {
            const pBody = onFootPlayer.getBody();
            const nx = fDist > 0.05 ? fdx / fDist : 0;
            const nz = fDist > 0.05 ? fdz / fDist : 1;
            pBody.velocity.x += nx * 11.5;
            pBody.velocity.y = Math.max(pBody.velocity.y, 6.2);
            pBody.velocity.z += nz * 11.5;
            onFootPlayer.takeDamage(45, 'Fuel Pump Explosion');
          }
        } else if (causedByPlayer && !mechController.isActive() && !borrowedVehicle.isActive()) {
          const tp = truckController.getBody().position;
          if (Math.hypot(tp.x - pos.x, tp.z - pos.z) < 8.5) {
            truckController.takeDamage(14, 'Fuel Pump Explosion');
          }
        }
      },
    }
  );

  trafficManager = new TrafficAndPoliceManager(
    scene,
    world,
    layout,
    vehicleMaterial,
    {
      onVehicleCrash: (pos, intensity, isPolice, causedByPlayer = true) => {
        audio.playCrash('car', intensity);
        if (!isPlayerResponsibleAt(pos, causedByPlayer)) return;
        truckController.triggerHopperBounce(0.45 + intensity * 0.55);
        truckController.triggerCameraShake(0.25 + intensity * 0.45, 0.3);
        if (!onFootPlayer.isActive() && !mechController.isActive() && !borrowedVehicle.isActive() && intensity > 0.52) {
          truckController.takeDamage(
            Math.round(intensity * (isPolice ? 9 : 6)),
            isPolice ? 'Police Ram' : 'Vehicle Crash'
          );
        }
        bumpChaosCombo();
        adjustMenace(isPolice ? 8 : 4);
        spawnWorldPopup(isPolice ? 'COP RAM!' : 'FENDER BENDER!', pos, isPolice ? 'red' : 'gold');
      },
      onCarHorn: (style) => {
        audio.playCarHorn(style);
      },
      onDriverEject: (pos, driverLabel, quote, truckPos, causedByPlayer) => {
        const driver = localsManager.spawnAngryLocal(pos, {
          label: driverLabel,
          quote,
          truckPos,
        });
        dynamicGrabbables.push(driver);
        if (isPlayerResponsibleAt(pos, causedByPlayer)) {
          adjustMenace(4);
          hud.showToast(`${driverLabel.toUpperCase()} GOT OUT FURIOUS!`, 'menace');
        }
      },
      onPoliceDispatched: (count) => {
        hud.showToast(
          count > 1 ? '🚨 BACKUP POLICE CRUISER DISPATCHED!' : '🚨 POLICE ARE AFTER YOU!',
          'menace'
        );
      },
      onPoliceSpeak: () => {
        audio.playAngryGibberish(true);
      },
      onOfficerDeploy: (pos, truckPos, officerLabel) => {
        const isArea51Base = layout.neighborhoodId === 'area51';
        const officer = localsManager.spawnAngryLocal(pos, {
          label: officerLabel ?? (isArea51Base ? 'Agent M.I.B.' : 'Officer Sarge'),
          quote: isArea51Base
            ? 'NOTHING TO SEE HERE! LOOK AT THE RED LIGHT!'
            : 'FREEZE, BIN BANDIT! STEP AWAY FROM THE CLAW!',
          truckPos,
          isPoliceOfficer: true,
        });
        dynamicGrabbables.push(officer);
        hud.showToast(
          isArea51Base
            ? '🕶️ MEN IN BLACK ON FOOT — DODGE THE NEURALYZER OR BIN HIM!'
            : '🚨 OFFICER ON FOOT — OUTRUN, HIDE OR BIN HIM!',
          'menace'
        );
        return officer.id;
      },
      onPoliceSirenBroken: (pos) => {
        audio.playSirenFail();
        truckController.triggerCameraShake(0.4, 0.3);
        spawnWorldPopup('SIREN BUSTED!', pos, 'cyan');
        hud.showToast('⚡ POLICE SIREN DISABLED!', 'cash');
      },
      onPolicePursuitEnded: (reason) => {
        menace = Math.min(menace, 42);
        if (reason === 'evaded') {
          hud.showToast('🚨 POLICE LOST YOU & GAVE UP THE CHASE!', 'cash');
        } else if (reason === 'officers_binned') {
          hud.showToast('🚨 ALL POLICE BINNED! PURSUIT ENDED!', 'cash');
        } else {
          hud.showToast('🚨 POLICE CRUISERS DISABLED! PURSUIT ENDED!', 'cash');
        }
      },
      onPoliceForceExhausted: () => {
        audio.playCashRegister();
        hud.showToast(
          '🏆 LOCAL POLICE FORCE EXHAUSTED! No more police left in this neighbourhood!',
          'cash'
        );
      },
      onDriverPulledFromTruck: (doorPos) => {
        if (!onFootPlayer.isActive() && !mechController.isActive()) {
          armSystem.forceRelease();
          const bp = truckController.getBody().position;
          const bq = truckController.getBody().quaternion;
          const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
            new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w)
          );
          onFootPlayer.enterOnFoot(new THREE.Vector3(bp.x, bp.y, bp.z), right);
          audio.playAngryGibberish(true);
          truckController.triggerCameraShake(0.45, 0.3);
          spawnWorldPopup('YANKED OUT!', doorPos, 'red');
          hud.showToast(
            '🚨 PULLED FROM CAB! RUN, PUNCH [F], SWIM, OR HIDE [C] BEFORE THEY TACKLE YOU!',
            'menace'
          );
        }
      },
      onPlayerArrested: (reason) => {
        trafficManager.clearPolice();
        trafficManager.resetArrestTimers();
        audio.playCompactorMaxed();
        hud.showToast(
          `🚓 BUSTED! ${reason} — Off to the Police Station Holding Cell! (-$${JAIL_ARREST_FINE} Jail Fine)`,
          'menace'
        );
        openEndOfShiftGarage(true);
      },
      onCouncilFine: (amount, reason) => {
        menace = Math.max(32, menace - 25);
        comboCount = 0;
        comboTimer = 0;
        chargeFine(amount, reason);
      },
      onSecurityFireWeapon: (origin, targetPos, weapon) => {
        area51Manager.spawnSecurityProjectile(origin, targetPos, weapon);
        audio.playPlasmaShot();
      },
    }
  );

  // --- Physical Visible Hopper Contents Manager ---
  const hopperContents = new HopperContentsManager(scene, truckRig, {
    onAlienBeamedUp: (worldPos) => {
      area51Manager.triggerAlienBeamUp(worldPos);
      audio.playBeamUp();
    },
    onPassengerSpeak: (_bubble, isPanic) => {
      audio.playAngryGibberish(isPanic);
    },
    onCompactOutcome: ({ injured, incapacitated, totalPeople }) => {
      if (totalPeople <= 0) return;
      if (incapacitated > 0) {
        adjustMenace(16 * incapacitated);
        truckController.triggerCameraShake(0.55, 0.35);
        hud.showToast(
          `💀 OH NO! ${incapacitated} PASSENGER(S) SQUISHED BY COMPACTOR!`,
          'menace'
        );
      } else if (injured > 0) {
        adjustMenace(9 * injured);
        hud.showToast(
          `🩹 OUCH! ${injured} PASSENGER(S) INJURED BY COMPACTOR!`,
          'menace'
        );
      }
    },
    onOfficerBinned: (entityId) => {
      trafficManager.notifyOfficerBinned(entityId);
    },
    onTipWorkerIncapacitated: (entityId) => {
      tipWorkers.notifyWorkerIncapacitated(entityId);
    },
    onNonJobEscaped: (entity, pos) => {
      spawnWorldPopup('ESCAPED!', pos, 'cyan');
      hud.showToast(`${entity.label} climbed out of the hopper!`, 'info');
    },
    onMechSpill: (pos, rubbishCount) => {
      propsManager.spawnRubbishBurst(pos, Math.max(14, Math.min(45, rubbishCount * 2)), 6.2);
      audio.playRubbishSpill();
    },
    onWaterPolluted: (pos) => {
      adjustMenace(4);
      audio.playUnderwaterBubbles();
      if (pollutionToastCooldown <= 0) {
        pollutionToastCooldown = 3.5;
        spawnWorldPopup('OCEAN POLLUTION!', pos, 'red');
        hud.showToast('🌊 RUBBISH DRIFTING OUT! Polluting the ocean! (+4 Menace)', 'menace');
      }
    },
    onPassengerDrowned: (entity) => {
      adjustMenace(15);
      audio.playUnderwaterBubbles();
      const p = truckController.getBody().position;
      spawnWorldPopup('DROWNED!', new THREE.Vector3(p.x, p.y + 1.5, p.z), 'red');
      hud.showToast(`💀 ${entity.label.toUpperCase()} DROWNED IN THE HOPPER! (+15 Menace)`, 'menace');
    },
    onGoreCompactGush: (hopperWorldPos, peopleCount, incapacitatedCount) => {
      if (!goreFx.isEnabled()) return;
      const bq = truckController.getBody().quaternion;
      goreFx.spawnHopperBloodGush(
        hopperWorldPos,
        new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w),
        peopleCount,
        incapacitatedCount
      );
      audio.playGoreSquish(Math.min(2.0, 0.75 + peopleCount * 0.45));
    },
    onDeadDumpedGore: (pos) => {
      if (!goreFx.isEnabled()) return;
      goreFx.spawnRoadBloodSplat(pos, 1.15);
      goreFx.spawnBloodBurst(pos, 16, 4.5);
      audio.playGoreSquish(0.95);
    },
    onCarShredBlocked: (entity) => {
      const bp = truckController.getBody().position;
      const bq = truckController.getBody().quaternion;
      const wPos = new THREE.Vector3(bp.x, bp.y, bp.z);
      const wQuat = new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w);
      const rearDir = new THREE.Vector3(0, 0, 1).applyQuaternion(wQuat).normalize();
      const sideDir = new THREE.Vector3(1, 0, 0).applyQuaternion(wQuat).normalize();
      const upDir = new THREE.Vector3(0, 1, 0).applyQuaternion(wQuat).normalize();
      const sparkPos = wPos.clone().addScaledVector(rearDir, 1.4).addScaledVector(upDir, 2.2);
      woodChipper.emitPlume(sparkPos, rearDir, sideDir, 'metal', 10);
      chipperLoadTimer = Math.max(chipperLoadTimer, 0.45);
      audio.playCrash('metal', 0.65);
      truckController.triggerCameraShake(0.22, 0.16);
      spawnWorldPopup('NEED LV 2 CHIPPER!', sparkPos, 'gold');
      hud.showToast(
        `⚠ Lv 1 Wood Chipper can't shred ${entity.label}! Upgrade to Lv 2 Industrial Car-Shredder ($950) at the Council Depot!`,
        'info'
      );
    },
    onItemShredded: ({ kind, count, entity, accentHex }) => {
      const bp = truckController.getBody().position;
      const bq = truckController.getBody().quaternion;
      const wPos = new THREE.Vector3(bp.x, bp.y, bp.z);
      const wQuat = new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w);
      const rearDir = new THREE.Vector3(0, 0, 1).applyQuaternion(wQuat).normalize();
      const sideDir = new THREE.Vector3(1, 0, 0).applyQuaternion(wQuat).normalize();
      const upDir = new THREE.Vector3(0, 1, 0).applyQuaternion(wQuat).normalize();
      const chutePos = wPos
        .clone()
        .addScaledVector(rearDir, 3.45)
        .addScaledVector(upDir, 2.05);

      woodChipper.emitSpray(chutePos, rearDir, sideDir, kind, count, accentHex);
      chipperLoadTimer = 1.05;
      audio.playWoodChipperShred(kind);
      truckController.triggerCameraShake(kind === 'metal' ? 0.34 : 0.18, 0.16);

      if (kind === 'wood') {
        // Legal wood mulch — NO council illegal dumping reports! Still annoys locals if sprayed!
        const annoyed = localsManager.notifyMulchSpray(chutePos, rearDir, 10.5);
        if (annoyed > 0) {
          adjustMenace(2 * annoyed);
          if (chipperMulchToastCooldown <= 0) {
            chipperMulchToastCooldown = 3.5;
            hud.showToast('🪵 Sprayed woodchip mulch onto a local! (Legal mulch — no council fine!)', 'info');
          }
        }
        if (entity) {
          spawnWorldPopup('🪵 WOOD MULCH!', chutePos, 'green');
        }
      } else if (kind === 'gore') {
        adjustMenace(18);
        bumpChaosCombo();
        goreFx.spawnBloodBurst(chutePos, 26, 7.2);
        goreFx.spawnRoadBloodSplat(
          new THREE.Vector3(chutePos.x + rearDir.x * 3.8, layout.getTerrainHeightAt?.(chutePos.x + rearDir.x * 3.8, chutePos.z + rearDir.z * 3.8) ?? 0, chutePos.z + rearDir.z * 3.8),
          1.4
        );
        audio.playGoreSquish(1.45);
        spawnWorldPopup('🩸 SHREDDED!!', chutePos, 'red');
        hud.showToast(
          `⚙️🩸 ${entity ? entity.label.toUpperCase() : 'SOMEONE'} WENT THROUGH THE WOOD CHIPPER!`,
          'menace'
        );
      } else if (kind === 'clean') {
        adjustMenace(15);
        bumpChaosCombo();
        spawnWorldPopup('🎉 CONFETTI SHRED!', chutePos, 'cyan');
        hud.showToast(
          `⚙️🎉 ${entity ? entity.label.toUpperCase() : 'SOMEONE'} GOT SHREDDED INTO CARTOON CONFETTI!`,
          'menace'
        );
      } else if (kind === 'metal') {
        adjustMenace(10);
        bumpChaosCombo();
        spawnWorldPopup('⚡ SCRAP SHREDDED!', chutePos, 'gold');
        hud.showToast(
          `⚙️⚡ ${entity ? entity.label.toUpperCase() : 'METAL'} SHREDDED INTO SPARKING SCRAP!`,
          'menace'
        );
      } else {
        // Non-wood shredded rubbish DOES count as normal rubbish mess if witnessed!
        if (chipperWitnessCooldown <= 0) {
          chipperWitnessCooldown = 2.8;
          const dumpSpot = chutePos.clone().addScaledVector(rearDir, 3.2);
          const witnesses = localsManager.notifyIllegalDump(dumpSpot, 18);
          if (witnesses > 0) {
            adjustMenace(4);
          }
        }
      }
    },
  });
  hopperContents.setGoreEnabled(userSettings.bloodAndGore);

  // --- Miniature Black Hole Manager (Lv 3 Compactor Singularity) ---
  const blackHole = new BlackHoleManager(scene, world, truckRig, {
    onTruckSwallowed: () => {
      audio.playExplosion();
      truckController.triggerCameraShake(1.1, 0.65);
      hud.showToast('🕳️ YOUR BIN TRUCK WAS ABSORBED BY THE BLACK HOLE!', 'menace');
      blackHole.clearAll();
      openEndOfShiftGarage(false);
    },
    onPlayerSuckedIn: (bhPos) => {
      audio.playProjectileHit();
      truckController.triggerCameraShake(0.75, 0.4);
      if (onFootPlayer.isActive() && !interiorManager.isInside()) {
        onFootPlayer.takeDamage(28, 'Black Hole Singularity');
      }
      spawnWorldPopup('🕳️ SPAGHETTIFIED!!', bhPos, 'red');
      hud.showToast('🕳️ SINGULARITY PULLED YOU IN! Sprint away!', 'menace');
    },
    onEntityAbsorbed: (entity) => {
      adjustMenace(2);
      if (entity.kind === 'police_officer') {
        trafficManager.notifyOfficerBinned(entity.id);
      }
      const bhPos = blackHole.getClosestPosition(truckController.getBody().position as unknown as THREE.Vector3);
      if (
        goreFx.isEnabled() &&
        bhPos &&
        (entity.kind === 'local' ||
          entity.kind === 'police_officer' ||
          entity.kind === 'school_child' ||
          entity.kind === 'patient' ||
          entity.kind === 'swimmer' ||
          entity.kind === 'taxi_passenger' ||
          entity.kind === 'sunbather' ||
          entity.kind === 'cyclist')
      ) {
        goreFx.spawnBloodBurst(new THREE.Vector3(bhPos.x, 2.2, bhPos.z), 20, 6.5);
        audio.playGoreSquish(0.95);
      }
      if (blackHoleAbsorbToastCooldown <= 0) {
        blackHoleAbsorbToastCooldown = 2.6;
        if (bhPos) {
          spawnWorldPopup(`ABSORBED ${entity.label.toUpperCase()}!`, new THREE.Vector3(bhPos.x, 2.2, bhPos.z), 'red');
        }
      }
    },
  });

  // --- Hydraulic Arm & Compactor ---
  armSystem = new HydraulicArmSystem(
    scene,
    world,
    truckController.getBody(),
    truckRig,
    {
      onGrab: () => {
        audio.playGrabClank();
      },
      onSkiLiftGrabbed: (chairEntity) => {
        if (alpineManager.attachTruckToChair(chairEntity.id, truckController.getBody())) {
          audio.playSkiLiftClank();
          truckController.triggerCameraShake(0.26, 0.2);
          const anchor = alpineManager.getActiveChairAnchorWorldPos();
          armSystem.setSkiLiftRideAnchor(anchor);
          const p = truckController.getBody().position;
          spawnWorldPopup('🚡 SKI LIFT RIDE!', new THREE.Vector3(p.x, p.y + 2.2, p.z), 'cyan');
          hud.showToast(
            '🚡 CLAMPED ONTO SKI LIFT CHAIR! Riding to the Summit — press [Q] or [E] to drop early!',
            'cash'
          );
        }
      },
      onBinEmptied: (entity) => {
        if (propsManager.isEntityRadioactive(entity)) {
          hopperHasRadioactive = true;
        }
        binsEmptied += 1;
        bumpChaosCombo();
        adjustMenace(-6);
        incrementObjective('empty_bins', 1);
        const p = truckController.getBody().position;
        spawnWorldPopup(
          `BIN ${binsEmptied}/${totalTownBins} (-6 MENACE)`,
          new THREE.Vector3(p.x, p.y + 1.5, p.z),
          'green'
        );
        hud.showToast(
          `${entity.label} Collected! (${binsEmptied}/${totalTownBins} bins — pay at End of Shift)`,
          'cash'
        );
        audio.playRubbishSpill();
      },
      onEntityHoppered: (entity) => {
        if (propsManager.isEntityRadioactive(entity) || entity.kind === 'radioactive_barrel') {
          hopperHasRadioactive = true;
        }
        audio.playBinClatter(0.95);
        if (entity.kind === 'vehicle') {
          bumpChaosCombo();
          adjustMenace(12);
          const p = truckController.getBody().position;
          spawnWorldPopup('CAR HOPPERED! 🚗', new THREE.Vector3(p.x, p.y + 1.8, p.z), 'cyan');
          hud.showToast(
            saveData.upgrades.compactorTier >= 1
              ? `🚗 ${entity.label.toUpperCase()} LOADED IN HOPPER! Press [R] to crush into a scrap cube!`
              : `🚗 ${entity.label.toUpperCase()} LOADED IN HOPPER! Upgrade Compactor at Depot to crush cars into cubes!`,
            'menace'
          );
        } else if (
          entity.kind !== 'local' &&
          entity.kind !== 'police_officer' &&
          entity.kind !== 'tip_worker' &&
          entity.kind !== 'ibis' &&
          entity.kind !== 'duck' &&
          entity.kind !== 'cyclist' &&
          entity.kind !== 'school_child' &&
          entity.kind !== 'patient' &&
          entity.kind !== 'swimmer' &&
          entity.kind !== 'taxi_passenger' &&
          entity.kind !== 'stranded_skier' &&
          entity.kind !== 'vip_skier'
        ) {
          bumpChaosCombo();
          adjustMenace(entity.menaceValue > 0 ? Math.ceil(entity.menaceValue * 0.5) : 4);
          const p = truckController.getBody().position;
          spawnWorldPopup("HOPPER'D!", new THREE.Vector3(p.x, p.y + 1.5, p.z), 'gold');
          hud.showToast(`${entity.label} Hopper'd!`, 'menace');
        }
      },
      onYeet: (entity, launchSpeed) => {
        recentPlayerActionTimer = Math.max(recentPlayerActionTimer, 4.5);
        bumpChaosCombo();
        adjustMenace(entity.kind === 'house_chunk' ? 14 : entity.kind === 'vehicle' ? 9 : 3);
        incrementObjective('yeet_props', 1);
        audio.playYeetWhoosh();
        const pos = new THREE.Vector3(
          entity.body.position.x,
          entity.body.position.y,
          entity.body.position.z
        );
        spawnWorldPopup(
          entity.kind === 'house_chunk' ? 'HOUSE FLUNG!!' : entity.kind === 'vehicle' ? 'CAR YEET!!' : 'YEET!',
          pos,
          'cyan'
        );
        hud.showToast(`YEET! ${entity.label} (${Math.round(launchSpeed * 3.6)} km/h)`, 'menace');
      },
      onCompact: (reducedFill, hadNonBinItem) => {
        audio.playCompactorCrunch(hadNonBinItem);
        truckController.triggerCameraShake(hadNonBinItem ? 0.35 : 0.16, 0.22);
        if (hadNonBinItem) {
          bumpChaosCombo();
          adjustMenace(5);
          hud.showToast('CRUNCH-BOING! Contraband Squished!', 'menace');
        } else if (reducedFill > 0) {
          hud.showToast(`Compacted! Freed ${Math.round(reducedFill)}% hopper space`, 'info');
        }
      },
      onCompactorMaxed: () => {
        audio.playCompactorMaxed();
        hud.showToast('PACKED SOLID! Drive to the TIP to dump!', 'info');
      },
      onCompactorBlockedByChipper: () => {
        audio.playCompactorMaxed();
        hud.showToast('⚙️ Turn OFF the Wood Chipper [X] before using the Compactor!', 'menace');
      },
      onBlackHoleFormed: () => {
        blackHole.spawnInHopper();
        audio.playBlackHoleSpawn();
        truckController.triggerCameraShake(0.65, 0.45);
        const p = truckController.getBody().position;
        spawnWorldPopup('🕳️ SINGULARITY!!', new THREE.Vector3(p.x, p.y + 2.4, p.z), 'red');
        hud.showToast(
          '🕳️ MINIATURE BLACK HOLE IN HOPPER! PRESS [Shift+Q] / [LB+X] TO EJECT!',
          'menace'
        );
      },
      onHopperFull: () => {
        hud.showToast('HOPPER FULL! Compact [R] or visit the TIP!', 'info');
      },
      onTruckBounce: (strength) => {
        truckController.triggerHopperBounce(strength);
      },
      onSpawnCompactorParticles: (worldPos, count) => {
        propsManager.spawnRubbishBurst(worldPos, count, 4.2);
      },
      onQuadJump: () => {
        audio.playTrampolineBoing();
        truckController.triggerCameraShake(0.24, 0.16);
      },
      onSolarLanceHit: (pos, hitEntity) => {
        localsManager.igniteLocalsNear(pos, 3.8);
        sideJobsManager.ignitePassengersNear(pos, 3.8);
        area51Manager.igniteAliensNear(pos, 3.8);
        recentPlayerActionTimer = Math.max(recentPlayerActionTimer, 3.0);
        if (hitEntity) {
          adjustMenace(3);
          audio.playMetalMelt();
          if (hitEntity.kind === 'radioactive_barrel') {
            audio.playExplosion();
          }
        }
      },
      onSolarLanceScorch: (pos) => {
        area51Manager.spawnScorchMark(pos, 0.95);
      },
    },
    hopperContents
  );

  applyAllUpgrades();

  // --- Launch Title Menu & Leaning Iced-Coffee Driver Backdrop ---
  const menuBackdrop = new MenuBackdropDiorama(scene, truckRig);
  let jailActivated = false;

  function activateJailIfNeeded(): void {
    if (!startedInJail || jailActivated) return;
    jailActivated = true;
    const policeDoorway = layout.doorways?.find((d) => d.kind === 'police_lobby');
    onFootPlayer.enterOnFoot(layout.policeStation.truckOutsidePos, new THREE.Vector3(1, 0, 0));
    if (policeDoorway) {
      interiorManager.enterJailCell(policeDoorway, teleportFromInterior);
    } else {
      onFootPlayer.enterInJail(layout.policeStation.cellSpawnPos);
    }
    hud.showToast(
      '🚓 YOU STARTED IN THE POLICE HOLDING CELL! Smash the cracked wall, pry the vent, snatch the keys, or bribe the cop ($80)!',
      'menace'
    );
  }

  const titleMenu = new TitleMenuOverlay(
    document.body,
    saveData,
    hasSaveOnLaunch,
    {
      initialShowArmRangeCircles: userSettings.showArmRangeCircles,
      initialBloodAndGore: userSettings.bloodAndGore,
      initialGraphicsQuality: userSettings.graphicsQuality,
      initialShowFpsCounter: userSettings.showFpsCounter,
      onStartGame: (chosenNeighborhood) => {
        unlockAudio();
        audio.setMenuMusic(false);
        if (chosenNeighborhood !== saveData.selectedNeighborhood) {
          saveData.selectedNeighborhood = chosenNeighborhood;
          saveProgress(saveData);
          try {
            window.sessionStorage.setItem('bts_skip_menu_once', '1');
          } catch {
            // Ignore storage restrictions
          }
          window.location.reload();
          return;
        }
        titleMenu.hide();
        menuBackdrop.setActive(false);
        hudEl.style.display = '';
        activateJailIfNeeded();
      },
      onResetSave: () => {
        saveData = deleteSavedProgress();
        applyAllUpgrades();
        return saveData;
      },
      onUnlockAllNeighborhoods: () => {
        unlockAllNeighborhoods(saveData);
        return saveData;
      },
      onToggleMute: () => {
        unlockAudio();
        audio.setMuted(!audio.isMuted());
      },
      onToggleBloom: () => {
        postFx.setEnabled(!postFx.isEnabled());
      },
      onToggleArmRangeCircles: () => {
        userSettings = {
          ...userSettings,
          showArmRangeCircles: !userSettings.showArmRangeCircles,
        };
        saveUserSettings(userSettings);
        armSystem.setShowRangeCircles(userSettings.showArmRangeCircles);
        return userSettings.showArmRangeCircles;
      },
      onToggleBloodAndGore: () => {
        userSettings = {
          ...userSettings,
          bloodAndGore: !userSettings.bloodAndGore,
        };
        saveUserSettings(userSettings);
        goreFx.setEnabled(userSettings.bloodAndGore);
        hopperContents.setGoreEnabled(userSettings.bloodAndGore);
        return userSettings.bloodAndGore;
      },
      onCycleGraphicsQuality: () => {
        return cycleGraphicsQuality();
      },
      onToggleFpsCounter: () => {
        userSettings = {
          ...userSettings,
          showFpsCounter: !userSettings.showFpsCounter,
        };
        saveUserSettings(userSettings);
        return userSettings.showFpsCounter;
      },
      onExportSaveCode: () => exportSaveCode(saveData),
      onImportSaveCode: (code) => {
        const res = importSaveCode(code);
        if (res.ok) {
          saveData = res.data;
          applyAllUpgrades();
        }
        return res;
      },
    }
  );

  if (showTitleOnLaunch) {
    hudEl.style.display = 'none';
    menuBackdrop.setActive(true);
    audio.setMenuMusic(true);
    truckController.updateIdle(0.016);
    menuBackdrop.update(0.016, camera);
  } else {
    titleMenu.hide();
    menuBackdrop.setActive(false);
    audio.setMenuMusic(false);
    hudEl.style.display = '';
    activateJailIfNeeded();
  }

  // Base static-list grabbables
  const baseGrabbables: GrabbableEntity[] = [
    ...propsManager.getGrabbables(),
    ...specialsManager.getGrabbables(),
    ...localsManager.getGrabbables(),
    ...cyclistsManager.getGrabbables(),
    ...tipWorkers.getGrabbables(),
  ];
  const minimapBins = binGrabbables.map((b) => ({
    x: b.body.position.x,
    z: b.body.position.z,
    emptied: b.isEmptied,
  }));

  const dynamicMats = new Set<THREE.Material>([
    ...truckRig.reverseLightMats,
    ...truckRig.brakeLightMats,
    ...(truckRig.headlightMats ?? []),
  ]);
  deduplicateSceneMaterials(scene, dynamicMats);

  const combinedGrabbables: GrabbableEntity[] = [];
  const blackHoleTargets: GrabbableEntity[] = [];
  const combinedBubbles: SpeechBubbleSource[] = [];
  const truckVelTmp = new THREE.Vector3();

  // --- Exhaust Puff Pool ---
  const exhaustPuffs: ExhaustPuff[] = [];
  const puffGeo = new THREE.DodecahedronGeometry(0.18, 0);
  const puffMat = new THREE.MeshStandardMaterial({
    color: 0xdbe2e8,
    roughness: 1,
    flatShading: true,
    transparent: true,
    opacity: 0.65,
  });
  for (let i = 0; i < 12; i++) {
    const mesh = new THREE.Mesh(puffGeo, puffMat.clone());
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    scene.add(mesh);
    exhaustPuffs.push({ mesh, active: false, vel: new THREE.Vector3(), age: 0, maxAge: 0.8 });
  }
  let exhaustSpawnTimer = 0;
  let exhaustCursor = 0;
  const exhaustWorldTmp = new THREE.Vector3();

  function updateExhaust(dt: number, rpm: number, isBoosting: boolean, active: boolean): void {
    if (active) {
      const interval = isBoosting ? 0.04 : THREE.MathUtils.lerp(0.28, 0.065, rpm);
      exhaustSpawnTimer += dt;
      if (exhaustSpawnTimer >= interval) {
        exhaustSpawnTimer = 0;
        const puff = exhaustPuffs[exhaustCursor];
        exhaustCursor = (exhaustCursor + 1) % exhaustPuffs.length;
        exhaustWorldTmp.copy(truckRig.exhaustLocal);
        truckRig.bodyGroup.localToWorld(exhaustWorldTmp);
        puff.active = true;
        puff.age = 0;
        puff.maxAge = 0.65 + Math.random() * 0.3;
        puff.mesh.position.copy(exhaustWorldTmp);
        puff.mesh.scale.setScalar((isBoosting ? 0.9 : 0.55) + rpm * 0.4);
        const mat = puff.mesh.material as THREE.MeshStandardMaterial;
        mat.color.setHex(isBoosting ? 0xffb347 : 0xdbe2e8);
        puff.mesh.visible = true;
        puff.vel.set(
          (Math.random() - 0.5) * 0.6,
          (isBoosting ? 3.2 : 1.8) + rpm * 1.4,
          (Math.random() - 0.5) * 0.6
        );
      }
    }

    for (const puff of exhaustPuffs) {
      if (!puff.active) continue;
      puff.age += dt;
      if (puff.age >= puff.maxAge) {
        puff.active = false;
        puff.mesh.visible = false;
        continue;
      }
      const t = puff.age / puff.maxAge;
      puff.mesh.position.addScaledVector(puff.vel, dt);
      puff.mesh.scale.setScalar(0.6 + t * 1.6);
      const mat = puff.mesh.material as THREE.MeshStandardMaterial;
      mat.opacity = (1 - t) * 0.55;
    }
  }

  let lawnDisturbCooldown = 0;
  let hornDisturbCooldown = 0;
  let wasHonking = false;

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, activePreset.maxDpr));
    renderer.setSize(window.innerWidth, window.innerHeight);
    postFx.resize(window.innerWidth, window.innerHeight);
  });

  // --- Main Fixed-Timestep Game Loop ---
  const FIXED_TIME_STEP = 1 / 60;
  let lastTime = performance.now();

  function animate(now: number): void {
    requestAnimationFrame(animate);

    const rawDt = (now - lastTime) / 1000;
    lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    if (rawDt > 0.0005 && rawDt < 0.5) {
      fpsSmoothed = fpsSmoothed * 0.9 + (1 / rawDt) * 0.1;
    }

    projectileToastCooldown = Math.max(0, projectileToastCooldown - dt);
    dropOffCooldown = Math.max(0, dropOffCooldown - dt);
    servoBuyCooldown = Math.max(0, servoBuyCooldown - dt);
    truckDamageToastCooldown = Math.max(0, truckDamageToastCooldown - dt);
    carDamageToastCooldown = Math.max(0, carDamageToastCooldown - dt);
    recentPlayerActionTimer = Math.max(0, recentPlayerActionTimer - dt);
    chipperLoadTimer = Math.max(0, chipperLoadTimer - dt);
    chipperWitnessCooldown = Math.max(0, chipperWitnessCooldown - dt);
    chipperMulchToastCooldown = Math.max(0, chipperMulchToastCooldown - dt);
    pollutionToastCooldown = Math.max(0, pollutionToastCooldown - dt);
    blackHoleAbsorbToastCooldown = Math.max(0, blackHoleAbsorbToastCooldown - dt);

    // --- Launch Title Menu & Iced-Coffee Backdrop Loop ---
    if (titleMenu.isVisible()) {
      const menuInput = truckController.pollInput();
      titleMenu.handleGamepad(
        menuInput.uiNavX,
        menuInput.uiNavY,
        menuInput.uiConfirmPressed,
        menuInput.uiCancelPressed
      );
      atmosphere.setClockPaused(true);
      const idleTel = truckController.updateIdle(dt);
      const atmoMenu = atmosphere.update(dt, idleTel.worldPosition);
      truckController.setHeadlightIntensity(atmoMenu.headlightFactor);
      destructiblesManager.setNightLightFactor(atmoMenu.headlightFactor);
      postFx.setNightIntensity(atmoMenu.headlightFactor);
      const mSnapX = Math.round(idleTel.worldPosition.x * 0.5) * 2;
      const mSnapZ = Math.round(idleTel.worldPosition.z * 0.5) * 2;
      sunLight.target.position.set(mSnapX, 0, mSnapZ);
      sunLight.position.set(
        mSnapX + atmoMenu.sunOffset.x,
        atmoMenu.sunOffset.y,
        mSnapZ + atmoMenu.sunOffset.z
      );
      menuBackdrop.update(dt, camera);
      audio.updateEngine(0, 0);
      audio.setWoodChipperWhir(false, 0);
      audio.setBlackHoleHum(0);
      postFx.render();
      return;
    }

    // Gentle natural menace decay
    if (menace > 0) {
      const hidingBoost = onFootPlayer.isActive() ? 1.8 : 0.55;
      if (!trafficManager.isPoliceActive() || onFootPlayer.isActive()) {
        menace = Math.max(0, menace - hidingBoost * dt);
      }
    }

    if (comboTimer > 0) {
      comboTimer = Math.max(0, comboTimer - dt);
      if (comboTimer <= 0) comboCount = 0;
    }

    for (let i = activePopups.length - 1; i >= 0; i--) {
      activePopups[i].age += dt;
      if (activePopups[i].age >= activePopups[i].maxAge) {
        activePopups.splice(i, 1);
      }
    }

    // 1. Poll Input (Keyboard + Mouse + Gamepad)
    const input = truckController.pollInput();
    if (
      !audioUnlocked &&
      (Math.abs(input.throttle) > 0.1 ||
        Math.abs(input.steer) > 0.1 ||
        input.armActionPressed ||
        input.boost ||
        input.horn ||
        input.uiConfirmPressed)
    ) {
      unlockAudio();
    }

    if (!depotModal && !upgradeShopModal && input.pausePressed) {
      isPaused = !isPaused;
    }

    const modalOpen =
      isPaused || depotModal !== null || upgradeShopModal !== null || hud.isWardrobeModalOpen();
    atmosphere.setClockPaused(modalOpen);

    // Full Gamepad / Arrow Modal Navigation (Bug 2 Fix!)
    if (modalOpen) {
      hud.handleModalGamepad(
        input.uiNavX,
        input.uiNavY,
        input.uiConfirmPressed,
        input.uiCancelPressed
      );
    }

    if (!modalOpen && input.checklistTogglePressed) {
      hud.toggleChecklist();
    }

    // Announce Nightfall Tip Closure once automatically when clock crosses 20:00
    const tipClosedForNight = atmosphere.isTipClosedForNight();
    if (tipClosedForNight && !announcedNightClosed) {
      announcedNightClosed = true;
      hud.showToast(
        '🌙 8:00 PM! Tip Closing — Return your truck to the Council Depot before 9:00 PM!',
        'menace'
      );
    } else if (!tipClosedForNight) {
      announcedNightClosed = false;
    }

    // Hard 9:00 PM Curfew Deadline!
    if (!modalOpen && !shiftEndedByCurfewOrWreck && atmosphere.isShiftTimeExpired()) {
      shiftEndedByCurfewOrWreck = true;
      const bp = truckController.getBody().position;
      const atDepot =
        Math.hypot(bp.x - layout.depotZone.center.x, bp.z - layout.depotZone.center.z) <=
        layout.depotZone.radius + 3.0;
      if (atDepot) {
        hud.showToast('🕘 9:00 PM! Truck returned to Council Depot right on time!', 'cash');
        openEndOfShiftGarage(false);
      } else {
        audio.playCompactorMaxed();
        hud.showToast(
          `🕘 9:00 PM SHIFT CURFEW EXPIRED! -$${LATE_CURFEW_FEE} Council Truck Retrieval Fee!`,
          'menace'
        );
        openEndOfShiftGarage(
          false,
          LATE_CURFEW_FEE,
          'Missed 9:00 PM Council Depot Curfew — Truck Retrieval Fee'
        );
      }
    }

    // Query ocean/pond water depth & Alpine mountain terrain height
    const truckPosPre = truckController.getBody().position;
    const truckWaterPre = layout.getWaterDepthAt?.(truckPosPre.x, truckPosPre.z) ?? null;
    const truckWaterSurfaceY = truckWaterPre && truckWaterPre.inWater ? truckWaterPre.surfaceY : null;
    const truckTerrainY = layout.getTerrainHeightAt?.(truckPosPre.x, truckPosPre.z) ?? 0;
    const truckFloorY = truckWaterPre && truckWaterPre.inWater ? truckWaterPre.floorY : truckTerrainY;
    const truckSubmersionRatio = truckController.getSubmersionRatio(truckWaterSurfaceY);

    // Handle early release while riding the Alpine Ski Lift!
    let skiLiftJustReleased = false;
    if (
      !modalOpen &&
      alpineManager.isTruckRidingLift() &&
      (input.yeetPressed || input.armActionPressed || input.toggleOnFootPressed)
    ) {
      alpineManager.detachTruckFromChair(truckController.getBody(), false);
      armSystem.setSkiLiftRideAnchor(null);
      skiLiftJustReleased = true;
    }

    // Check nearby hijacked/driveable neighbourhood car while on foot
    const jailedInside = interiorManager.isPlayerJailedInside();
    const nearbyDriveableVehicle =
      onFootPlayer.isActive() && !jailedInside
        ? trafficManager.findNearestDriveableVehicle(onFootPlayer.getWorldPosition(), 4.8)
        : null;
    const distOnFootToTruck = onFootPlayer.isActive()
      ? Math.hypot(
          onFootPlayer.getWorldPosition().x - truckPosPre.x,
          onFootPlayer.getWorldPosition().z - truckPosPre.z
        )
      : Infinity;
    const distOnFootToCar =
      onFootPlayer.isActive() && nearbyDriveableVehicle
        ? Math.hypot(
            onFootPlayer.getWorldPosition().x - nearbyDriveableVehicle.body.position.x,
            onFootPlayer.getWorldPosition().z - nearbyDriveableVehicle.body.position.z
          )
        : Infinity;
    const canEnterTruckNow =
      onFootPlayer.isActive() && distOnFootToTruck < 4.8 && truckSubmersionRatio <= 0.5;
    const preferHijackCar =
      nearbyDriveableVehicle !== null &&
      (!canEnterTruckNow || distOnFootToCar < distOnFootToTruck);

    const insideBuilding = interiorManager.isInside();
    const interiorTransitioning = interiorManager.isTransitioning();
    const interiorBounds = interiorManager.getInteriorBounds();
    const canBoardUfoNow =
      onFootPlayer.isActive() &&
      !insideBuilding &&
      !jailedInside &&
      flyableUfo.canBoard(onFootPlayer.getWorldPosition());
    const area51InteractPrompt =
      onFootPlayer.isActive() && !insideBuilding && !jailedInside
        ? area51Manager.getInteractPrompt(
            onFootPlayer.getWorldPosition(),
            Boolean(saveData.singularityBlueprintsStolen),
            Boolean(saveData.energyWeaponTechStolen),
            Boolean(saveData.ufoTractorBlueprintsStolen)
          )
        : null;
    const nearbyChangeRoom =
      onFootPlayer.isActive() && !insideBuilding && !jailedInside && layout.changeRooms
        ? layout.changeRooms.find((cr) => {
            const fp = onFootPlayer.getWorldPosition();
            return Math.hypot(fp.x - cr.pos.x, fp.z - cr.pos.z) <= 3.6;
          }) ?? null
        : null;
    const interiorLooseBinPos =
      onFootPlayer.isActive() && insideBuilding ? interiorManager.getInteriorLooseBinPos() : null;
    const nearInteriorBin =
      interiorLooseBinPos !== null &&
      Math.hypot(
        onFootPlayer.getWorldPosition().x - interiorLooseBinPos.x,
        onFootPlayer.getWorldPosition().z - interiorLooseBinPos.z
      ) <= 2.9;
    const outdoorBinAction =
      onFootPlayer.isActive() && !insideBuilding && !jailedInside
        ? onFootPlayer.getNearbyBinAction(combinedGrabbables)
        : null;
    const wheelBinPrompt: string | null = !onFootPlayer.isActive() || jailedInside
      ? null
      : insideBuilding
        ? carriedInteriorBin
          ? '🗑️ [V]/[Y] Set Wheelie Bin Down Inside'
          : nearInteriorBin
            ? '🗑️ [V]/[Y] Wheel Bin Behind You (Carry Outside!)'
            : null
        : outdoorBinAction?.prompt ?? null;

    // --- On-Foot Right Tipped Bin / Wheel Upright Bin ([V] / Gamepad Y) ---
    if (!modalOpen && onFootPlayer.isActive() && !jailedInside && input.wheelBinPressed) {
      if (insideBuilding) {
        if (carriedInteriorBin) {
          const fp = onFootPlayer.getWorldPosition();
          interiorManager.dropInteriorBin(carriedInteriorBin.binId, carriedInteriorBin.kind, fp);
          carriedInteriorBin = null;
          audio.playBinClatter(0.5);
          hud.showToast('🗑️ Set wheelie bin down inside.', 'info');
        } else if (nearInteriorBin) {
          const picked = interiorManager.pickupInteriorBin();
          if (picked) {
            carriedInteriorBin = { binId: picked.binId, kind: picked.kind };
            audio.playGrabClank();
            hud.showToast('🗑️ Grabbed wheelie bin! Walk out the door [E] to wheel it outside!', 'cash');
          }
        }
      } else {
        const res = onFootPlayer.rightOrWheelBin(combinedGrabbables);
        if (res) {
          audio.playGrabClank();
          if (res.action === 'righted') {
            hud.showToast(`🗑️ Stood ${res.bin.label} back upright! Press [V]/[Y] again to wheel it!`, 'info');
          } else if (res.action === 'wheeled') {
            hud.showToast(`🗑️ Wheeling ${res.bin.label}! Press [V]/[Y] to release, or [E] to bring indoors!`, 'info');
          } else {
            hud.showToast(`🗑️ Released ${res.bin.label}.`, 'info');
          }
        }
      }
    }

    // --- Truck Servo-Tendril Beam Cycle ([T] / D-Pad Left) & Multi-Arm Toggle ([B]) ---
    if (
      !modalOpen &&
      !onFootPlayer.isActive() &&
      !mechController.isActive() &&
      !borrowedVehicle.isActive() &&
      !flyableUfo.isActive()
    ) {
      if (input.armBeamCyclePressed) {
        if (saveData.upgrades.armTractorUnlocked >= 1 || saveData.upgrades.armLaserUnlocked >= 1) {
          const nextBeam = armSystem.cycleBeamMode();
          audio.playComboChime(nextBeam === 'none' ? 1 : nextBeam === 'tractor' ? 4 : 6);
          const label =
            nextBeam === 'tractor'
              ? '🛸 GRAVITON TRACTOR BEAM DEPLOYED! (Cyan LEDs — Hold [RMB/Z/LT] Aim + [LMB] Fire)'
              : nextBeam === 'laser'
                ? '☀️ SOLAR-LANCE MELTER BEAM DEPLOYED! (Orange-Red LEDs — Hold [RMB/Z/LT] Aim + [LMB] Fire)'
                : '🦾 Arm Beam Disengaged (Standard Grabber Mode)';
          hud.showToast(label, nextBeam === 'none' ? 'info' : 'cash');
        } else {
          hud.showToast('🔒 Unlock Graviton Tractor or Solar-Lance Melter Beam at the Depot first!', 'info');
        }
      }
      if (input.armMultiTogglePressed && saveData.upgrades.armTier >= 4) {
        const allOn = armSystem.toggleMultiArm();
        audio.playGrabClank();
        hud.showToast(
          allOn
            ? saveData.upgrades.armTier >= 5
              ? '🕷️ QUAD SERVO-TENDRILS DEPLOYED! ([J/RB] Jump • Boost Spider-Sprint • Climb Walls!)'
              : '🦾 DUAL SERVO-TENDRILS DEPLOYED!'
            : '🦾 Classic Single Servo Arm Mode',
          'info'
        );
      }
    }
    const nearbyDoorway =
      onFootPlayer.isActive() &&
      !insideBuilding &&
      !interiorTransitioning &&
      !jailedInside &&
      layout.doorways
        ? interiorManager.getNearestDoorway(
            onFootPlayer.getWorldPosition(),
            layout.doorways,
            (idx) => destructiblesManager.isHouseIntact(idx)
          )
        : null;

    // --- Toggle On-Foot / Enter-Exit Bin Truck, Flyable UFO, or Neighbourhood Car [G] ---
    if (!modalOpen && !insideBuilding && !interiorTransitioning && !skiLiftJustReleased && !alpineManager.isTruckRidingLift() && input.toggleOnFootPressed) {
      if (flyableUfo.isActive()) {
        if (!flyableUfo.isLanding()) {
          const landPos = flyableUfo.beginLanding();
          if (landPos) {
            onFootPlayer.enterOnFoot(landPos, new THREE.Vector3(1, 0, 0));
            onFootPlayer.teleportTo(new THREE.Vector3(landPos.x, Math.max(0.2, landPos.y), landPos.z));
            audio.setUfoHum(0);
          } else {
            hud.showToast('🛸 Descending to land saucer smoothly...', 'info');
          }
        }
      } else if (mechController.isActive()) {
        hud.showToast('Transform back to Truck [M] before hopping out!', 'info');
      } else if (borrowedVehicle.isActive()) {
        const exitPos = borrowedVehicle.exitVehicle() ?? new THREE.Vector3(truckPosPre.x, 1, truckPosPre.z);
        trafficManager.releasePlayerVehicle();
        onFootPlayer.enterOnFoot(exitPos, new THREE.Vector3(0, 0, 0));
        onFootPlayer.teleportTo(new THREE.Vector3(exitPos.x, Math.max(0.2, exitPos.y), exitPos.z));
        hud.showToast(
          '🦺 Exited vehicle! Bin Truck marked [T] on radar — or Radio Sky-Drop [R]!',
          'info'
        );
      } else if (!onFootPlayer.isActive()) {
        if (truckSubmersionRatio > 0.5) {
          hud.showToast(
            '🤿 Too deep underwater! Surface more than halfway above water to exit cab.',
            'info'
          );
        } else {
          const bodyP = truckController.getBody().position;
          const q = truckController.getBody().quaternion;
          const right = new THREE.Vector3(1, 0, 0).applyQuaternion(
            new THREE.Quaternion(q.x, q.y, q.z, q.w)
          );
          onFootPlayer.enterOnFoot(new THREE.Vector3(bodyP.x, bodyP.y, bodyP.z), right);
          hud.showToast(
            '🦺 On Foot! [G] Enter Truck, UFO or Cars • [F] Punch • [C] Crouch/Hide',
            'info'
          );
        }
      } else {
        if (canBoardUfoNow) {
          onFootPlayer.exitOnFoot();
          flyableUfo.enterUfo();
          trafficManager.resetArrestTimers();
        } else if (canEnterTruckNow && !preferHijackCar) {
          onFootPlayer.exitOnFoot();
          trafficManager.resetArrestTimers();
          hud.showToast('🚚 Back in the driver seat!', 'info');
        } else if (nearbyDriveableVehicle) {
          const claimed = trafficManager.claimVehicleForPlayer(
            nearbyDriveableVehicle.id,
            onFootPlayer.getWorldPosition()
          );
          if (claimed) {
            onFootPlayer.exitOnFoot();
            borrowedVehicle.enterVehicle(claimed);
            trafficManager.resetArrestTimers();
            adjustMenace(claimed.isPolice ? 14 : 8);
            spawnWorldPopup(
              claimed.isPolice ? 'COP CAR STOLEN!' : 'CAR HIJACKED!',
              new THREE.Vector3(claimed.body.position.x, claimed.body.position.y + 1.4, claimed.body.position.z),
              'red'
            );
            hud.showToast(
              claimed.isPolice
                ? '🚓 HIJACKED POLICE CRUISER! [H] Toggle Siren • [G] Exit Car!'
                : `🚗 HIJACKED ${claimed.label.toUpperCase()}! [G] Exit Car!`,
              'menace'
            );
          }
        } else if (distOnFootToTruck < 4.8 && truckSubmersionRatio > 0.5) {
          hud.showToast(
            '🤿 Truck is too deep underwater! It must be more than halfway above water to enter.',
            'info'
          );
        } else {
          hud.showToast('Walk closer to your Bin Truck or any neighbourhood car to hop in!', 'info');
        }
      }
    }

    // --- Toggle Bipedal Bin-Mech Mode [M] (with Smooth Reverse Transform Animation!) ---
    if (!modalOpen && input.toggleMechPressed && !mechController.isTransforming()) {
      if (saveData.upgrades.mechUnlocked < 1) {
        hud.showToast('🤖 Unlock Bipedal Bin-Mech ($550) in the Garage between shifts!', 'info');
      } else if (onFootPlayer.isActive() || borrowedVehicle.isActive() || flyableUfo.isActive()) {
        hud.showToast('Get back inside your Bin Truck [G] to transform!', 'info');
      } else if (!mechController.isActive()) {
        if (woodChipperActive) {
          woodChipperActive = false;
          hopperContents.setWoodChipperActive(false);
          armSystem.setWoodChipperActive(false);
        }
        armSystem.forceRelease();
        armSystem.setVisible(false);
        const bp = truckController.getBody().position;
        const bq = truckController.getBody().quaternion;
        const wPos = new THREE.Vector3(bp.x, bp.y, bp.z);
        const wQuat = new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w);

        // Changing to Mech form triggers a full Dump / Eject action!
        if (blackHole.isInHopper()) {
          blackHole.ejectFromHopper(wPos, wQuat);
          audio.playBlackHoleEject();
        }
        const { dumpedFill } = armSystem.dumpHopperAnywhere();
        const spilled = hopperContents.spillForMechTransform(wPos, wQuat);
        if (dumpedFill > 2) {
          const rearDir = new THREE.Vector3(0, 0, 1).applyQuaternion(wQuat).normalize();
          const dumpOrigin = wPos.clone().addScaledVector(rearDir, 3.8);
          propsManager.spawnIllegalDumpPile(dumpOrigin, dumpedFill);
          propsManager.spawnRubbishBurst(dumpOrigin, 16, 4.5);
          audio.playRubbishSpill();
        }
        mechController.setDamageRatio(
          truckController.getTruckHp() / Math.max(1, truckController.getTruckMaxHp())
        );
        mechController.enterMech(truckController.getBody(), truckRig, layout);
        audio.playMechTransform(true);
        truckController.triggerCameraShake(0.5, 0.35);
        const spilledSomething =
          dumpedFill > 2 || spilled.spilledRubbishCount > 0 || spilled.spilledPeopleCount > 0;
        hud.showToast(
          spilledSomething
            ? '🤖 BIN-MECH ACTIVATED! Hopper contents dumped & ejected onto the road!'
            : '🤖 BIN-MECH ACTIVATED! [SPACE] Smash • [F] Jetpack • [M] Return to Truck',
          'menace'
        );
      } else {
        // Bug 4 Fix: Smooth reverse fold-back animation before showing truck!
        audio.playMechTransform(false);
        truckController.triggerCameraShake(0.3, 0.25);
        mechController.beginExitMech(() => {
          truckRig.root.visible = true;
          armSystem.setVisible(true);
          hud.showToast('🚚 Transformed back into Bin Truck!', 'info');
        });
      }
    }

    // --- Toggle Wood Chipper Attachment ON/OFF ([X] / Gamepad D-Pad Right) ---
    if (!modalOpen && !onFootPlayer.isActive() && !mechController.isActive() && !borrowedVehicle.isActive() && input.toggleChipperPressed) {
      if (saveData.upgrades.woodChipperUnlocked < 1) {
        hud.showToast('⚙️ Unlock Wood Chipper Attachment ($520) at the Council Depot!', 'info');
      } else {
        woodChipperActive = !woodChipperActive;
        hopperContents.setWoodChipperActive(woodChipperActive);
        armSystem.setWoodChipperActive(woodChipperActive);
        audio.playGrabClank();
        hud.showToast(
          woodChipperActive
            ? '⚙️ WOOD CHIPPER ON! Blades deployed — feed trees for legal mulch or anything else to shred!'
            : '⚙️ Wood Chipper OFF — blades retracted.',
          woodChipperActive ? 'menace' : 'info'
        );
      }
    }

    // --- Radio Truck Sky-Drop while On Foot ([R] / [B]) ---
    if (!modalOpen && !insideBuilding && !interiorTransitioning && onFootPlayer.isActive() && input.radioDropPressed) {
      if (saveData.upgrades.radioDropUnlocked < 1) {
        hud.showToast('📡 Unlock Radio Truck Sky-Drop ($380) in the Garage!', 'info');
      } else {
        const fwd = onFootPlayer.getForwardDir();
        const pPos = onFootPlayer.getWorldPosition();
        const dropTarget = pPos.clone().addScaledVector(fwd, 7.5);
        const yaw = Math.atan2(-fwd.x, -fwd.z);
        if (!radioSkyDrop.triggerDrop(dropTarget, truckController.getBody(), yaw)) {
          hud.showToast(`📡 Radio cooling down (${Math.ceil(radioSkyDrop.getCooldown())}s)...`, 'info');
        }
      }
    }

    // Check Zones & Jail Interaction
    const bodyPos = truckController.getBody().position;
    const isDrivingBinTruck =
      !onFootPlayer.isActive() &&
      !mechController.isActive() &&
      !borrowedVehicle.isActive() &&
      !flyableUfo.isActive();
    const inTipZone = isDrivingBinTruck && layout.isInTipZone(bodyPos.x, bodyPos.z);
    const inDepotZone =
      isDrivingBinTruck &&
      Math.hypot(bodyPos.x - layout.depotZone.center.x, bodyPos.z - layout.depotZone.center.z) <=
        layout.depotZone.radius;
    const inSchoolZone =
      layout.hasSchool &&
      isDrivingBinTruck &&
      layout.isInSchoolZone(bodyPos.x, bodyPos.z);
    const inHospitalZone =
      layout.hasHospital &&
      isDrivingBinTruck &&
      layout.isInHospitalZone(bodyPos.x, bodyPos.z);
    const inLifeguardZone =
      isDrivingBinTruck &&
      !!layout.lifeguardZone &&
      Math.hypot(bodyPos.x - layout.lifeguardZone.center.x, bodyPos.z - layout.lifeguardZone.center.z) <=
        layout.lifeguardZone.radius;
    const inSkiPatrolZone =
      isDrivingBinTruck &&
      !!layout.skiPatrolZone &&
      Math.hypot(bodyPos.x - layout.skiPatrolZone.center.x, bodyPos.z - layout.skiPatrolZone.center.z) <=
        layout.skiPatrolZone.radius;
    const inSummitLodgeZone =
      isDrivingBinTruck &&
      !!layout.summitLodgeZone &&
      Math.hypot(bodyPos.x - layout.summitLodgeZone.center.x, bodyPos.z - layout.summitLodgeZone.center.z) <=
        layout.summitLodgeZone.radius;
    const inChaletShuttleZone =
      isDrivingBinTruck &&
      !!layout.chaletShuttleZone &&
      Math.hypot(bodyPos.x - layout.chaletShuttleZone.center.x, bodyPos.z - layout.chaletShuttleZone.center.z) <=
        layout.chaletShuttleZone.radius;
    const inLaunchPadZone =
      isDrivingBinTruck &&
      !!layout.launchPadZone &&
      Math.hypot(bodyPos.x - layout.launchPadZone.center.x, bodyPos.z - layout.launchPadZone.center.z) <=
        layout.launchPadZone.radius;
    const inContainmentZone =
      isDrivingBinTruck &&
      !!layout.containmentZone &&
      Math.hypot(bodyPos.x - layout.containmentZone.center.x, bodyPos.z - layout.containmentZone.center.z) <=
        layout.containmentZone.radius;
    const inSmuggleDropZone =
      isDrivingBinTruck &&
      !!layout.area51?.smuggleDropZone &&
      Math.hypot(
        bodyPos.x - layout.area51.smuggleDropZone.center.x,
        bodyPos.z - layout.area51.smuggleDropZone.center.z
      ) <= layout.area51.smuggleDropZone.radius;
    const inSecurityDropZone =
      isDrivingBinTruck &&
      !!layout.area51?.securityDropZone &&
      Math.hypot(
        bodyPos.x - layout.area51.securityDropZone.center.x,
        bodyPos.z - layout.area51.securityDropZone.center.z
      ) <= layout.area51.securityDropZone.radius;
    let activeTaxiZone: TaxiZoneInfo | null = null;
    if (isDrivingBinTruck && layout.taxiZones) {
      for (let i = 0; i < layout.taxiZones.length; i++) {
        const z = layout.taxiZones[i];
        if (Math.hypot(bodyPos.x - z.center.x, bodyPos.z - z.center.z) <= z.radius) {
          activeTaxiZone = z;
          break;
        }
      }
    }
    const activePlayerX = onFootPlayer.isActive()
      ? onFootPlayer.getWorldPosition().x
      : borrowedVehicle.isActive()
        ? borrowedVehicle.getWorldPosition().x
        : bodyPos.x;
    const activePlayerZ = onFootPlayer.isActive()
      ? onFootPlayer.getWorldPosition().z
      : borrowedVehicle.isActive()
        ? borrowedVehicle.getWorldPosition().z
        : bodyPos.z;
    const inServoZone = layout.isInServoZone(activePlayerX, activePlayerZ);
    const nearbyWitness =
      onFootPlayer.isActive() && !modalOpen
        ? localsManager.findNearestReportingWitness(onFootPlayer.getWorldPosition(), 4.2)
        : null;

    let armInput =
      modalOpen || skiLiftJustReleased
        ? {
            ...input,
            armActionPressed: false,
            yeetPressed: false,
            compactPressed: false,
            dumpHopperComboPressed: false,
          }
        : input;
    let suppressOnFootJump = false;

    // --- Bribe Nearby Calling Witness on Foot ([E] / [Space]) ---
    if (!modalOpen && onFootPlayer.isActive() && nearbyWitness && armInput.armActionPressed) {
      suppressOnFootJump = true;
      armInput = { ...armInput, armActionPressed: false };
      if (saveData.bankCash >= WITNESS_BRIBE_COST) {
        saveData.bankCash -= WITNESS_BRIBE_COST;
        saveProgress(saveData);
        localsManager.bribeNearestWitness(onFootPlayer.getWorldPosition(), 4.2);
        audio.playCashRegister();
        spawnWorldPopup(`BRIBED -$${WITNESS_BRIBE_COST} 🤫`, nearbyWitness.pos, 'gold');
      } else {
        hud.showToast(
          `Need $${WITNESS_BRIBE_COST} to bribe ${nearbyWitness.label}! Punch [F] to stop the call!`,
          'info'
        );
      }
    }

    // --- Open Council Depot Workshop (Upgrades, Repairs & End Shift) ---
    if (!modalOpen && inDepotZone && armInput.armActionPressed) {
      depotModal = buildDepotModalData();
      armInput = { ...armInput, armActionPressed: false };
    }

    // --- Dual-Button Combo ([Shift+Q] / [LB+X]): Eject Black Hole, Dump at Tip, Dump-Deliver Side Jobs, OR Illegal Dump Anywhere! ---
    if (!modalOpen && isDrivingBinTruck && armInput.dumpHopperComboPressed) {
      const bp = truckController.getBody().position;
      const bq = truckController.getBody().quaternion;
      const wPos = new THREE.Vector3(bp.x, bp.y, bp.z);
      const wQuat = new THREE.Quaternion(bq.x, bq.y, bq.z, bq.w);

      if (blackHole.isInHopper()) {
        if (blackHole.ejectFromHopper(wPos, wQuat)) {
          recentPlayerActionTimer = Math.max(recentPlayerActionTimer, 4.5);
          armSystem.clearHopperFill();
          hopperContents.clearAllAtTip();
          audio.playBlackHoleEject();
          truckController.triggerCameraShake(0.55, 0.35);
          spawnWorldPopup('🕳️ BLACK HOLE EJECTED!', wPos, 'cyan');
          hud.showToast(
            '🕳️ BLACK HOLE EJECTED ONTO THE ROAD! Keep clear — use Turbo Boost [F] to escape its pull!',
            'menace'
          );
        }
      } else if (inTipZone) {
        const curSpeedKmh = Math.hypot(
          truckController.getBody().velocity.x,
          truckController.getBody().velocity.z
        ) * 3.6;
        if (curSpeedKmh > 8.0) {
          hud.showToast('🛑 Bring the Bin Truck to a stop inside the Tip Bay before dumping!', 'info');
        } else {
          const curManifest = hopperContents.getManifest();
          const peopleInside =
            curManifest.kids +
            curManifest.patients +
            curManifest.swimmers +
            curManifest.taxiPassengers +
            (curManifest.strandedSkiers ?? 0) +
            (curManifest.vipSkiers ?? 0) +
            curManifest.locals +
            curManifest.cops;
          const hasOccupants = hopperContents.hasAnyOccupants();
          const dumped = armSystem.dumpHopperAtTip();
          if (dumped.dumpedFill > 0.5 || peopleInside > 0 || hasOccupants) {
            adjustMenace(-15);
            incrementObjective('dump_tip', 1);
            truckController.triggerHopperBounce(1.3);
            truckController.triggerCameraShake(0.35, 0.3);
            audio.playTipDumpFanfare();
            const dumpPos = new THREE.Vector3(layout.tipZone.center.x, 1.8, layout.tipZone.center.z);
            propsManager.spawnRubbishBurst(dumpPos, 32, 6.0);
            tipWorkers.notifyRubbishDumpedAtTip(dumpPos);
            spawnWorldPopup('HOPPER EMPTIED! (-15 MENACE)', dumpPos, 'green');
            if (binsEmptied >= totalTownBins) {
              hud.showToast(
                `✅ HOPPER DUMPED AT TIP! All ${binsEmptied}/${totalTownBins} bins collected — head to the Council Depot to finish your shift!`,
                'cash'
              );
            } else {
              hud.showToast(
                `✅ HOPPER DUMPED AT TIP! (${binsEmptied}/${totalTownBins} bins collected — keep rolling, or end shift at the Council Depot!)`,
                'cash'
              );
            }
          } else {
            hud.showToast(
              'Hopper is already empty! Collect more bins — or head to the Council Depot to end your shift.',
              'info'
            );
          }
        }
      } else {
        // Check if dumping entire hopper inside a matching Side-Job drop-off zone (delivers even stuck/injured passengers!)
        let dumpDelivered = false;
        if (inSchoolZone && hopperContents.hasRelevantPassengers('school')) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('school');
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 120;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(dRes.incapacitatedCount > 0 ? 12 : -8);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('school');
            audio.playSchoolBell();
            audio.playCashRegister();
            spawnWorldPopup(`SCHOOL DUMP-DELIVERY! +$${earned}`, wPos, 'gold');
            hud.showToast(`🏫 DUMP-DELIVERED ${dRes.deliveredCount} SCHOOL KID(S) FOR +$${earned}!`, 'cash');
          }
        } else if (inHospitalZone && hopperContents.hasRelevantPassengers('hospital')) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('hospital');
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 150;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(dRes.incapacitatedCount > 0 ? 14 : -10);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('hospital');
            audio.playTipDumpFanfare();
            audio.playCashRegister();
            spawnWorldPopup(`ER DUMP-DELIVERY! +$${earned}`, wPos, 'cyan');
            hud.showToast(`🏥 DUMP-DELIVERED ${dRes.deliveredCount} PATIENT(S) AT ER FOR +$${earned}!`, 'cash');
          }
        } else if (inLifeguardZone && hopperContents.hasRelevantPassengers('lifeguard')) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('lifeguard');
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 165;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(dRes.incapacitatedCount > 0 ? 12 : -8);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('lifeguard');
            audio.playTipDumpFanfare();
            audio.playCashRegister();
            spawnWorldPopup(`BEACH DUMP-RESCUE! +$${earned}`, wPos, 'cyan');
            hud.showToast(`🛟 DUMP-DELIVERED ${dRes.deliveredCount} SWIMMER(S) ONTO SAFE SAND FOR +$${earned}!`, 'cash');
          }
        } else if (activeTaxiZone && hopperContents.hasRelevantPassengers('taxi', activeTaxiZone.id)) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('taxi', activeTaxiZone.id);
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 160;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(dRes.incapacitatedCount > 0 ? 10 : -6);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('taxi');
            audio.playTaxiBell();
            audio.playCashRegister();
            spawnWorldPopup(`TAXI DUMP-DELIVERY! +$${earned}`, wPos, 'gold');
            hud.showToast(`🚕 DUMP-DELIVERED ${dRes.deliveredCount} FARE(S) AT ${activeTaxiZone.label.toUpperCase()} FOR +$${earned}!`, 'cash');
          }
        } else if (inSkiPatrolZone && hopperContents.hasRelevantPassengers('ski_patrol')) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('ski_patrol');
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 170;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(dRes.incapacitatedCount > 0 ? 14 : -8);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('ski_patrol');
            audio.playTipDumpFanfare();
            audio.playCashRegister();
            spawnWorldPopup(`SKI PATROL DUMP! +$${earned}`, wPos, 'cyan');
            hud.showToast(`⛑️ DUMP-DELIVERED ${dRes.deliveredCount} SKIER(S) TO SKI PATROL FOR +$${earned}!`, 'cash');
          }
        } else if (inSummitLodgeZone && hopperContents.hasRelevantPassengers('alpine_shuttle', 'summit')) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('alpine_shuttle', 'summit');
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 205;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(dRes.incapacitatedCount > 0 ? 12 : -8);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('alpine_shuttle');
            audio.playTaxiBell();
            audio.playCashRegister();
            spawnWorldPopup(`SUMMIT VIP DUMP! +$${earned}`, wPos, 'gold');
            hud.showToast(`🏔️ DUMP-DELIVERED ${dRes.deliveredCount} VIP(S) AT SUMMIT LODGE FOR +$${earned}!`, 'cash');
          }
        } else if (inChaletShuttleZone && hopperContents.hasRelevantPassengers('alpine_shuttle', 'chalet')) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('alpine_shuttle', 'chalet');
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 170;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(dRes.incapacitatedCount > 0 ? 10 : -6);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('alpine_shuttle');
            audio.playTaxiBell();
            audio.playCashRegister();
            spawnWorldPopup(`CHALET VIP DUMP! +$${earned}`, wPos, 'gold');
            hud.showToast(`☕ DUMP-DELIVERED ${dRes.deliveredCount} VIP(S) AT CHALET FOR +$${earned}!`, 'cash');
          }
        } else if (inLaunchPadZone && hopperContents.hasRelevantPassengers('launch_pad')) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('launch_pad');
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 260;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(dRes.incapacitatedCount > 0 ? 12 : -12);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('launch_pad');
            audio.playAlienChatter();
            audio.playCashRegister();
            spawnWorldPopup(`🪐 XENON-9 HOME! +$${earned}`, wPos, 'cyan');
            hud.showToast(`🪐 SMUGGLED ${dRes.deliveredCount} ALIEN(S) HOME TO PLANET XENON-9 FOR +$${earned}!`, 'cash');
          }
        } else if (inContainmentZone && hopperContents.hasRelevantPassengers('containment')) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('containment');
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 175;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(dRes.incapacitatedCount > 0 ? 12 : -10);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('containment');
            audio.playTaxiBell();
            audio.playCashRegister();
            spawnWorldPopup(`HAZMAT DELIVERED! +$${earned}`, wPos, 'gold');
            hud.showToast(`☢️ DUMP-DELIVERED ${dRes.deliveredCount} HAZMAT TECH(S) FOR +$${earned}!`, 'cash');
          }
        } else if (inSmuggleDropZone && hopperContents.hasRelevantPassengers('smuggle_drop')) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('smuggle_drop');
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 220;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(6);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('smuggle');
            audio.playCashRegister();
            spawnWorldPopup(`🕵️ SMUGGLED IN! +$${earned}`, wPos, 'gold');
            hud.showToast(`🕵️ DUMP-SMUGGLED ${dRes.deliveredCount} NUTTER(S) INSIDE AREA 51 FOR +$${earned}!`, 'cash');
          }
        } else if (inSecurityDropZone && hopperContents.hasRelevantPassengers('security_drop')) {
          const dRes = hopperContents.dumpDeliverMatchingPassengers('security_drop');
          if (dRes.deliveredCount > 0) {
            dumpDelivered = true;
            const earned = dRes.deliveredCount * 120;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(-25);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('smuggle');
            audio.playTaxiBell();
            audio.playCashRegister();
            spawnWorldPopup(`🕶️ SNITCHED! +$${earned}`, wPos, 'cyan');
            hud.showToast(`🕶️ TURNED IN ${dRes.deliveredCount} NUTTER(S) TO SECURITY FOR +$${earned} (-25 Menace)!`, 'cash');
          }
        }

        const curManifest = hopperContents.getManifest();
        const peopleInside =
          curManifest.kids +
          curManifest.patients +
          curManifest.swimmers +
          curManifest.taxiPassengers +
          (curManifest.strandedSkiers ?? 0) +
          (curManifest.vipSkiers ?? 0) +
          (curManifest.roswellAliens ?? 0) +
          (curManifest.hazmatScientists ?? 0) +
          (curManifest.conspiracyNutters ?? 0) +
          curManifest.locals +
          curManifest.cops;
        const hasOccupants = hopperContents.hasAnyOccupants();
        const { dumpedFill } = armSystem.dumpHopperAnywhere();
        if (dumpedFill > 2 || peopleInside > 0 || hasOccupants || dumpDelivered) {
          const rearDir = new THREE.Vector3(0, 0, 1).applyQuaternion(wQuat).normalize();
          const dumpOrigin = wPos.clone().addScaledVector(rearDir, 4.2);
          hopperContents.dumpAllRubbishToRoad(wPos, wQuat);
          if (dumpedFill > 2) {
            propsManager.spawnIllegalDumpPile(dumpOrigin, dumpedFill);
            propsManager.spawnRubbishBurst(dumpOrigin, 20, 4.8);
          }
          audio.playRubbishSpill();
          truckController.triggerHopperBounce(0.95);
          if (dumpedFill > 2) {
            const witnessCount = localsManager.notifyIllegalDump(
              dumpOrigin,
              Math.max(15, dumpedFill)
            );
            if (witnessCount > 0) {
              adjustMenace(6);
              spawnWorldPopup('ILLEGAL DUMPING!', dumpOrigin, 'red');
            } else if (!dumpDelivered) {
              spawnWorldPopup('SNEAKY DUMP 😎', dumpOrigin, 'gold');
              hud.showToast('🗑 Dumped rubbish on the street — nobody saw a thing!', 'info');
            }
          }
        } else {
          hud.showToast('Hopper is already empty!', 'info');
        }
      }
      armInput = { ...armInput, dumpHopperComboPressed: false };
    }

    // --- Pocket Interior Interactions & Doorway Entry ([E] / [Space]) ---
    if (!modalOpen && !interiorTransitioning && onFootPlayer.isActive() && armInput.armActionPressed) {
      if (insideBuilding) {
        if (
          interiorManager.tryInteractInside(
            onFootPlayer.getWorldPosition(),
            buildInteriorActionContext(),
            () => {}
          )
        ) {
          suppressOnFootJump = true;
          armInput = { ...armInput, armActionPressed: false };
        }
      } else if (nearbyChangeRoom) {
        activeWardrobeRoomLabel = nearbyChangeRoom.label;
        hud.openWardrobeModal({
          bankCash: saveData.bankCash,
          ownedOutfits: [...(saveData.ownedOutfits ?? ['default'])],
          equippedOutfit: saveData.equippedOutfit ?? 'default',
          roomLabel: nearbyChangeRoom.label,
        });
        suppressOnFootJump = true;
        armInput = { ...armInput, armActionPressed: false };
      } else if (nearbyDoorway) {
        interiorManager.beginEnter(nearbyDoorway);
        suppressOnFootJump = true;
        armInput = { ...armInput, armActionPressed: false };
      } else if (
        area51Manager.tryInteract(
          onFootPlayer.getWorldPosition(),
          Boolean(saveData.singularityBlueprintsStolen),
          Boolean(saveData.energyWeaponTechStolen),
          Boolean(saveData.ufoTractorBlueprintsStolen)
        )
      ) {
        suppressOnFootJump = true;
        armInput = { ...armInput, armActionPressed: false };
      }
    }

    // --- Suburb Servo Pie & Iced Coffee Healing ($15, +60 HP) ---
    if (!modalOpen && !insideBuilding && inServoZone && armInput.armActionPressed && servoBuyCooldown <= 0) {
      servoBuyCooldown = 1.0;
      suppressOnFootJump = true;
      const curHp = onFootPlayer.getHp();
      const maxHp = onFootPlayer.getMaxHp();
      if (curHp >= maxHp) {
        hud.showToast('🥧☕ Already at full HP! Come back when locals rough you up.', 'info');
      } else if (saveData.bankCash < SERVO_MEAL_COST) {
        hud.showToast(`Need $${SERVO_MEAL_COST} for a Pie & Iced Coffee! Complete a side job or shift.`, 'info');
      } else {
        saveData.bankCash -= SERVO_MEAL_COST;
        saveProgress(saveData);
        const healed = onFootPlayer.heal(SERVO_MEAL_HEAL);
        audio.playHealGulp();
        spawnWorldPopup(`🥧☕ +${healed} HP!`, new THREE.Vector3(activePlayerX, 1.8, activePlayerZ), 'green');
        hud.showToast(`PIE & ICED COFFEE (-$${SERVO_MEAL_COST})! Healed +${healed} HP!`, 'cash');
      }
      armInput = { ...armInput, armActionPressed: false };
    }

    // 2. Step Physics World (frozen cleanly while paused!)
    if (!isPaused) {
      world.step(FIXED_TIME_STEP, dt, 3);
    }

    // 3. Update Active Vehicle / Mech / Hijacked Car / On-Foot Controller & Radio Sky-Drop
    const truckBody = truckController.getBody();
    if (!isPaused) {
      radioSkyDrop.update(dt, truckBody);
    }

    let activeTelemetry: TruckTelemetry;
    if (flyableUfo.isActive()) {
      truckController.updateIdle(dt, truckFloorY);
      const ufoInput = modalOpen
        ? { ...input, throttle: 0, steer: 0, brake: false, boost: false, horn: false, punchPressed: false, armActionPressed: false }
        : input;
      activeTelemetry = flyableUfo.update(dt, ufoInput, camera, combinedGrabbables);
    } else if (mechController.isActive()) {
      mechController.setDamageRatio(
        truckController.getTruckHp() / Math.max(1, truckController.getTruckMaxHp())
      );
      flyableUfo.updateParked(dt);
      activeTelemetry = mechController.update(
        dt,
        modalOpen ? { ...input, throttle: 0, steer: 0, boost: false, armActionPressed: false, yeetPressed: false } : input,
        truckBody,
        camera,
        layout
      );
    } else if (alpineManager.isTruckRidingLift()) {
      flyableUfo.updateParked(dt);
      if (!isPaused) {
        alpineManager.update(dt, truckBody, new THREE.Vector3(truckBody.position.x, truckBody.position.y, truckBody.position.z));
      }
      armSystem.setSkiLiftRideAnchor(alpineManager.getActiveChairAnchorWorldPos());
      activeTelemetry = truckController.updateOnSkiLift(dt, camera);
    } else if (borrowedVehicle.isActive()) {
      flyableUfo.updateParked(dt);
      truckController.updateIdle(dt, truckFloorY);
      const carPos = borrowedVehicle.getWorldPosition();
      const carWater = layout.getWaterDepthAt?.(carPos.x, carPos.z);
      const carTerrainY = layout.getTerrainHeightAt?.(carPos.x, carPos.z) ?? 0;
      const carFloorY = carWater && carWater.inWater ? carWater.floorY : carTerrainY;
      borrowedVehicle.setOnIce(Boolean(layout.isOnIce?.(carPos.x, carPos.z)));
      const driveInput = modalOpen
        ? { ...input, throttle: 0, steer: 0, brake: true, boost: false, horn: false }
        : input;
      activeTelemetry = borrowedVehicle.update(dt, driveInput, camera, carFloorY);
    } else if (onFootPlayer.isActive()) {
      flyableUfo.updateParked(dt);
      activeTelemetry = truckController.updateIdle(dt, truckFloorY);
    } else {
      flyableUfo.updateParked(dt);
      const driveInput = modalOpen
        ? { ...input, throttle: 0, steer: 0, brake: true, boost: false, horn: false }
        : input;
      activeTelemetry = truckController.update(dt, driveInput, camera, false, truckFloorY);
    }

    const onFootPosBefore = onFootPlayer.getWorldPosition();
    const onFootInPond = !insideBuilding && layout.isInPond(onFootPosBefore.x, onFootPosBefore.z);
    const onFootTelemetry = onFootPlayer.update(
      dt,
      modalOpen || interiorTransitioning
        ? { ...input, throttle: 0, steer: 0, armActionPressed: false, punchPressed: false }
        : input,
      camera,
      activeTelemetry.worldPosition,
      onFootInPond,
      suppressOnFootJump,
      interiorBounds
    );

    if (!isPaused) {
      // Gradual sobering up over time (~9 minutes from 10 drinks so drunk effects last much longer)
      if (drunkLevel > 0) {
        drunkLevel = Math.max(0, drunkLevel - 0.018 * dt);
      }
      if (vomitTimer > 0) {
        vomitTimer = Math.max(0, vomitTimer - dt);
      }
      onFootPlayer.setDrunkLevel(drunkLevel);
      truckController.setDrunkLevel(drunkLevel);

      interiorManager.setTimeOfDay(atmosphere.getMode());
      interiorManager.update(
        dt,
        onFootTelemetry.worldPosition,
        onFootTelemetry.active && onFootTelemetry.isHidden,
        teleportFromInterior,
        (delta) => adjustMenace(delta)
      );
    }

    const activeBody = borrowedVehicle.isActive() && borrowedVehicle.getBody()
      ? borrowedVehicle.getBody()!
      : truckBody;
    truckVelTmp.set(activeBody.velocity.x, activeBody.velocity.y, activeBody.velocity.z);

    // Update Atmosphere, Night Lights, Bloom & sun shadow grid
    const focusX = onFootTelemetry.active ? onFootTelemetry.worldPosition.x : activeTelemetry.worldPosition.x;
    const focusZ = onFootTelemetry.active ? onFootTelemetry.worldPosition.z : activeTelemetry.worldPosition.z;
    const focusPos = onFootTelemetry.active ? onFootTelemetry.worldPosition : activeTelemetry.worldPosition;
    const isOnAlienPlanet = Boolean(layout.area51?.alienPlanet && focusZ < -400);

    // 100% visibility isolation between Earth Sector 51 & Planet Xenon-9!
    if (layout.area51?.earthWorldGroup) {
      layout.area51.earthWorldGroup.visible = !isOnAlienPlanet;
    }
    if (layout.area51?.alienPlanetGroup) {
      layout.area51.alienPlanetGroup.visible = isOnAlienPlanet;
    }

    atmosphere.setAlienPlanetMode(isOnAlienPlanet);
    const atmo = atmosphere.update(dt, focusPos);
    truckController.setHeadlightIntensity(atmo.headlightFactor);
    destructiblesManager.setNightLightFactor(atmo.headlightFactor);
    postFx.setNightIntensity(atmo.headlightFactor);
    const snapX = Math.round(focusX * 0.5) * 2;
    const snapZ = Math.round(focusZ * 0.5) * 2;
    sunLight.target.position.set(snapX, 0, snapZ);
    sunLight.position.set(snapX + atmo.sunOffset.x, atmo.sunOffset.y, snapZ + atmo.sunOffset.z);

    // 4. Rebuild combined grabbables list
    combinedGrabbables.length = 0;
    for (let i = 0; i < baseGrabbables.length; i++) combinedGrabbables.push(baseGrabbables[i]);
    const jobGrabbables = sideJobsManager.getGrabbables();
    for (let i = 0; i < jobGrabbables.length; i++) combinedGrabbables.push(jobGrabbables[i]);
    const alpineGrabbables = alpineManager.getGrabbables();
    for (let i = 0; i < alpineGrabbables.length; i++) combinedGrabbables.push(alpineGrabbables[i]);
    const area51Grabbables = area51Manager.getGrabbables();
    for (let i = 0; i < area51Grabbables.length; i++) combinedGrabbables.push(area51Grabbables[i]);
    for (let i = 0; i < dynamicGrabbables.length; i++) combinedGrabbables.push(dynamicGrabbables[i]);
    const debrisGrabbables = destructiblesManager.getGrabbableDebris();
    for (let i = 0; i < debrisGrabbables.length; i++) combinedGrabbables.push(debrisGrabbables[i]);
    if (saveData.upgrades.armTier >= 1) {
      const treeGrabbables = destructiblesManager.getGrabbableTrees();
      for (let i = 0; i < treeGrabbables.length; i++) combinedGrabbables.push(treeGrabbables[i]);
    }
    if (saveData.upgrades.armTier >= 2) {
      const vehGrabbables = trafficManager.getGrabbableVehicles();
      for (let i = 0; i < vehGrabbables.length; i++) combinedGrabbables.push(vehGrabbables[i]);
    }
    if (saveData.upgrades.armTier >= 3) {
      const houseGrabbables = destructiblesManager.getGrabbableHouses();
      for (let i = 0; i < houseGrabbables.length; i++) combinedGrabbables.push(houseGrabbables[i]);
    }

    // 5. Update Hydraulic Arm (with camera for Graviton Tractor / Solar-Lance aim reticle!)
    const armEffectiveInput =
      onFootTelemetry.active || mechController.isActive() || borrowedVehicle.isActive() || flyableUfo.isActive()
        ? {
            ...armInput,
            armActionPressed: false,
            yeetPressed: false,
            compactPressed: false,
            armBeamAimHeld: false,
            armBeamFireHeld: false,
            quadJumpPressed: false,
          }
        : armInput;
    const armTelemetry = armSystem.update(dt, armEffectiveInput, combinedGrabbables, camera);
    if (armTelemetry.hopperFill <= 1) {
      hopperHasRadioactive = false;
    }
    audio.setBeamHum(
      !isPaused && isDrivingBinTruck ? armSystem.getBeamMode() : 'none',
      !isPaused && isDrivingBinTruck && armSystem.isBeamFiring()
    );

    // 6. Update World Systems (BEFORE hopperContents.update!)
    if (!isPaused) {
      const cullActors = activePreset.cullDistActors;
      const cullProps = activePreset.cullDistProps;
      destructiblesManager.update(dt, focusPos, cullProps + 18);
      specialsManager.update(
        dt,
        truckBody,
        new THREE.Vector3(truckBody.position.x, truckBody.position.y, truckBody.position.z),
        saveData.upgrades.amphibiousUnlocked >= 1,
        cullActors
      );
      propsManager.update(dt, focusPos, cullProps);
      localsManager.update(
        dt,
        activeTelemetry.worldPosition,
        onFootTelemetry.active && !insideBuilding
          ? {
              pos: onFootTelemetry.worldPosition,
              active: true,
              isHidden: onFootTelemetry.isHidden,
            }
          : undefined,
        cullActors
      );
      const isEvening = atmosphere.getShiftHour() >= 17.5;
      sideJobsManager.update(
        dt,
        focusPos,
        isEvening,
        (idx) => destructiblesManager.isHouseIntact(idx),
        cullActors + 15
      );
      cyclistsManager.update(dt, focusPos, cullActors);
      tipWorkers.update(dt, truckBody, onFootTelemetry.active ? onFootTelemetry.worldPosition : null);
      if (!alpineManager.isTruckRidingLift()) {
        alpineManager.update(dt, truckBody, focusPos, cullActors + 10);
      }
      area51Manager.update(
        dt,
        truckBody,
        focusPos,
        onFootTelemetry.active && !insideBuilding ? onFootTelemetry.worldPosition : null,
        cullActors + 14,
        {
          grabbables: combinedGrabbables,
          ufoPos: flyableUfo.isActive() ? flyableUfo.getWorldPosition() : null,
          onFootBody: onFootTelemetry.active && !insideBuilding ? onFootPlayer.getBody() : null,
          extraDynamicBodies:
            borrowedVehicle.isActive() && borrowedVehicle.getBody()
              ? [borrowedVehicle.getBody()!]
              : undefined,
          truckInput:
            !onFootTelemetry.active &&
            !mechController.isActive() &&
            !borrowedVehicle.isActive() &&
            !flyableUfo.isActive() &&
            !modalOpen
              ? { throttle: input.throttle, steer: input.steer, boost: input.boost }
              : undefined,
        }
      );

      // Drive-through Stargate Teleportation Check for Truck / Mech / Car / UFO / On-Foot!
      if (flyableUfo.isActive()) {
        area51Manager.checkStargateTeleport(
          flyableUfo.getWorldPosition(),
          false,
          flyableUfo.getVelocity(),
          (destPos, destYaw, destVel) => flyableUfo.teleportTo(destPos, destYaw, destVel)
        );
      } else if (onFootTelemetry.active && !insideBuilding) {
        const pb = onFootPlayer.getBody();
        area51Manager.checkStargateTeleport(
          new THREE.Vector3(pb.position.x, pb.position.y, pb.position.z),
          false,
          new THREE.Vector3(pb.velocity.x, pb.velocity.y, pb.velocity.z),
          (destPos, destYaw, destVel) => {
            onFootPlayer.teleportTo(destPos, destYaw, false);
            pb.velocity.set(destVel.x, destVel.y, destVel.z);
          }
        );
      } else {
        const tpBody = borrowedVehicle.isActive() && borrowedVehicle.getBody()
          ? borrowedVehicle.getBody()!
          : truckBody;
        area51Manager.checkStargateTeleport(tpBody, true);
      }
      trafficManager.update(
        dt,
        onFootTelemetry.active && !onFootTelemetry.isHidden ? onFootTelemetry.worldPosition : activeTelemetry.worldPosition,
        truckVelTmp,
        onFootTelemetry.active ? onFootTelemetry.speedKmh : activeTelemetry.speedKmh,
        menace,
        mechController.isActive() || flyableUfo.isActive() || modalOpen || jailedInside || insideBuilding,
        onFootTelemetry.active,
        cullActors + 18
      );

      // Police On-Foot Pursuit Tackle Check (player can run, punch, swim or hide after being pulled from truck!)
      if (onFootTelemetry.active && !modalOpen && !jailedInside && !insideBuilding) {
        const officerPositions: THREE.Vector3[] = [];
        for (let i = 0; i < dynamicGrabbables.length; i++) {
          const g = dynamicGrabbables[i];
          if (g.kind === 'police_officer' && !g.isInHopper && !g.isGrabbed && g.body.position.y > -20) {
            officerPositions.push(
              new THREE.Vector3(g.body.position.x, g.body.position.y, g.body.position.z)
            );
          }
        }
        trafficManager.updateOnFootArrest(
          dt,
          onFootTelemetry.worldPosition,
          onFootTelemetry.isHidden,
          officerPositions,
          onFootTelemetry.isSprinting
        );
      }

      // Build universal target list for Black Hole (includes ALL cars & police cruisers regardless of armTier!)
      blackHoleTargets.length = 0;
      for (let i = 0; i < combinedGrabbables.length; i++) {
        blackHoleTargets.push(combinedGrabbables[i]);
      }
      if (saveData.upgrades.armTier < 2) {
        const allVehicles = trafficManager.getGrabbableVehicles();
        for (let i = 0; i < allVehicles.length; i++) {
          blackHoleTargets.push(allVehicles[i]);
        }
      }

      // Update Miniature Black Hole (Turbo Boost breaks free; pulls ALL nearby props, people, cars & on-foot player!)
      const isTruckBoosting = isDrivingBinTruck && activeTelemetry.isBoosting;
      blackHole.update(
        dt,
        truckBody,
        blackHoleTargets,
        isTruckBoosting,
        onFootTelemetry.active && !insideBuilding ? onFootPlayer.getBody() : null
      );

      // --- Radiation Exposure, Geiger Counter & Hazmat Protection ---
      if (stargateRadTimer > 0) {
        stargateRadTimer = Math.max(0, stargateRadTimer - dt);
      }
      if (radVomitCooldown > 0) {
        radVomitCooldown = Math.max(0, radVomitCooldown - dt);
      }
      const curHopperManifest = hopperContents.getManifest();
      const hazmatCountInHopper = curHopperManifest.hazmatScientists ?? 0;
      let radSourceRate = 0;
      let geigerRateHz = 0;
      if (isDrivingBinTruck && hazmatCountInHopper > 0) {
        radSourceRate += 14 * hazmatCountInHopper;
        geigerRateHz = Math.max(geigerRateHz, 8 + hazmatCountInHopper * 4);
      }
      if (isDrivingBinTruck && hopperHasRadioactive) {
        radSourceRate += 12;
        geigerRateHz = Math.max(geigerRateHz, 9);
      }
      if (!insideBuilding && layout.area51?.enabled) {
        for (let i = 0; i < combinedGrabbables.length; i++) {
          const g = combinedGrabbables[i];
          if (g.isInHopper || !g.mesh.visible) continue;
          if (g.kind === 'radioactive_barrel' || propsManager.isEntityRadioactive(g)) {
            const dSq =
              (g.body.position.x - focusX) * (g.body.position.x - focusX) +
              (g.body.position.z - focusZ) * (g.body.position.z - focusZ);
            if (dSq < 20.25) {
              radSourceRate += 10;
              geigerRateHz = Math.max(geigerRateHz, 11);
              break;
            }
          }
        }
      }
      if (stargateRadTimer > 0) {
        geigerRateHz = Math.max(geigerRateHz, 16 + (stargateRadTimer / 7.5) * 12);
        radiationLevel = Math.max(radiationLevel, 45 + (stargateRadTimer / 7.5) * 45);
      } else if (radSourceRate > 0) {
        radiationLevel = Math.min(100, radiationLevel + radSourceRate * dt);
      } else {
        radiationLevel = Math.max(0, radiationLevel - 14 * dt);
      }
      audio.setGeigerRate(isPaused ? 0 : geigerRateHz);
      onFootPlayer.setRadiationLevel(radiationLevel);

      if (!onFootPlayer.isRadiationImmune() && radiationLevel >= 40 && !modalOpen && !shiftEndedByCurfewOrWreck) {
        const intensity = (radiationLevel - 35) / 65;
        radDamageAccum += (2.4 + intensity * 4.2) * dt;
        if (radDamageAccum >= 4.0) {
          const dmg = Math.floor(radDamageAccum);
          radDamageAccum -= dmg;
          onFootPlayer.takeDamage(dmg, 'Radiation Sickness');
        }
        if (radiationLevel >= 68 && radVomitCooldown <= 0) {
          radVomitCooldown = 9.0;
          vomitTimer = 2.2;
          audio.playVomit();
          onFootPlayer.triggerVomit();
          hud.showToast('☢️🤮 RADIATION SICKNESS! Put on a Hazmat Suit at the Depot or Change Room!', 'menace');
        }
      } else {
        radDamageAccum = 0;
      }

      // Rip nearby static fences, streetlamps, trees & houses into flying debris toward the singularity!
      const activeHoles = blackHole.getActiveHoles();
      if (activeHoles.length > 0) {
        destructiblesManager.applyBlackHolePull(activeHoles, dt);
      }
      goreFx.update(dt);
      woodChipper.update(
        dt,
        saveData.upgrades.woodChipperUnlocked >= 1,
        woodChipperActive && isDrivingBinTruck
      );
    }
    waypointBeacon.update(dt);

    // 7. Update Physical Visible Hopper Contents (including ocean rubbish pollution & underwater passengers!)
    const postWater = layout.getWaterDepthAt?.(
      truckBody.position.x,
      truckBody.position.z
    );
    const hopperWaterSurfaceY = postWater && postWater.inWater ? postWater.surfaceY : null;
    if (!isPaused) {
      hopperContents.update(
        dt,
        new THREE.Vector3(truckBody.velocity.x, truckBody.velocity.y, truckBody.velocity.z),
        new THREE.Quaternion(
          truckBody.quaternion.x,
          truckBody.quaternion.y,
          truckBody.quaternion.z,
          truckBody.quaternion.w
        ),
        armTelemetry.hopperFill,
        armTelemetry.compactedFloor,
        hopperWaterSurfaceY
      );
    }

    // Subtle underwater camera fog & deep teal tint when driving submerged in the Bayside Ocean
    const camUnderwater =
      !!layout.ocean?.enabled &&
      camera.position.x > layout.ocean.shoreX &&
      camera.position.y < layout.ocean.waterSurfaceY - 0.05;
    if (camUnderwater) {
      underwaterTintActive = true;
      if (scene.background instanceof THREE.Color) {
        scene.background.copy(underwaterBgColor);
      }
      if (scene.fog instanceof THREE.Fog) {
        scene.fog.color.copy(underwaterBgColor);
        scene.fog.near = 10;
        scene.fog.far = 82;
      }
    } else if (underwaterTintActive) {
      underwaterTintActive = false;
      if (scene.fog instanceof THREE.Fog) {
        scene.fog.near = activePreset.fogNear;
        scene.fog.far = activePreset.fogFar;
      }
    }

    // 8. Stop-and-Honk Side Job Drop-Offs (Only pays for passengers who actually climb out! Stuck/incapacitated passengers require dumping the hopper [Shift+Q] / [LB+X])
    const hornJustPressed = !onFootTelemetry.active && !mechController.isActive() && activeTelemetry.isHonking && !wasHonking;
    if (!modalOpen && hornJustPressed && dropOffCooldown <= 0) {
      if (inSchoolZone && hopperContents.hasRelevantPassengers('school')) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'school',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 120;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(res.incapacitatedCount > 0 ? 8 : -12);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('school');
            audio.playSchoolBell();
            audio.playCashRegister();
            spawnWorldPopup(`SCHOOL RUN! +$${earned}`, activeTelemetry.worldPosition, 'gold');
            const detail =
              res.stuckCount > 0
                ? `${res.escapedCount}/${res.relevantCount} climbed out (${res.stuckCount} stuck — dump hopper [Shift+Q] to deliver them!)`
                : `All ${res.escapedCount} kids hopped out safely! (-12 Menace)`;
            hud.showToast(`🏫 SCHOOL RUN PAID +$${earned}! ${detail}`, 'cash');
          } else {
            audio.playSchoolBell();
            hud.showToast(
              `⚠ Kid couldn't climb out! Dump the entire hopper [Shift+Q] / [LB+X] here to deliver them!`,
              'info'
            );
          }
        } else {
          hud.showToast('SLOW DOWN & STOP TO LET THE KIDS OUT!', 'info');
        }
      } else if (inHospitalZone && hopperContents.hasRelevantPassengers('hospital')) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'hospital',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 150;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(res.incapacitatedCount > 0 ? 10 : -14);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('hospital');
            audio.playTipDumpFanfare();
            spawnWorldPopup(`ER DROP-OFF! +$${earned}`, activeTelemetry.worldPosition, 'cyan');
            const detail =
              res.stuckCount > 0
                ? `${res.escapedCount}/${res.relevantCount} scrambled out (${res.stuckCount} stuck — dump hopper [Shift+Q] to deliver them!)`
                : `Patients delivered! (-14 Menace)`;
            hud.showToast(`🏥 AMBULANCE RUN PAID +$${earned}! ${detail}`, 'cash');
          } else {
            hud.showToast(
              `⚠ Patient couldn't climb out! Dump the entire hopper [Shift+Q] / [LB+X] at ER to deliver them!`,
              'info'
            );
          }
        } else {
          hud.showToast('STOP THE TRUCK TO UNLOAD PATIENTS AT ER!', 'info');
        }
      } else if (inLifeguardZone && hopperContents.hasRelevantPassengers('lifeguard')) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'lifeguard',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 165;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(res.incapacitatedCount > 0 ? 8 : -12);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('lifeguard');
            audio.playTipDumpFanfare();
            audio.playCashRegister();
            spawnWorldPopup(`LIFEGUARD RESCUE! +$${earned}`, activeTelemetry.worldPosition, 'cyan');
            const detail =
              res.stuckCount > 0
                ? `${res.escapedCount}/${res.relevantCount} reached sand (${res.stuckCount} stuck — dump hopper [Shift+Q] to deliver them!)`
                : `Swimmer rescued back to dry sand! (-12 Menace)`;
            hud.showToast(`🛟 LIFEGUARD RESCUE PAID +$${earned}! ${detail}`, 'cash');
          } else {
            hud.showToast(
              `⚠ Swimmer couldn't climb out! Dump the entire hopper [Shift+Q] / [LB+X] on the safe beach to deliver them!`,
              'info'
            );
          }
        } else {
          hud.showToast('STOP ON THE SAFE BEACH ZONE TO UNLOAD SWIMMERS!', 'info');
        }
      } else if (
        activeTaxiZone &&
        hopperContents.hasRelevantPassengers('taxi', activeTaxiZone.id)
      ) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'taxi',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion,
            activeTaxiZone.id
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 160;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(res.incapacitatedCount > 0 ? 8 : -10);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('taxi');
            audio.playTaxiBell();
            audio.playCashRegister();
            spawnWorldPopup(`TAXI FARE! +$${earned}`, activeTelemetry.worldPosition, 'gold');
            hud.showToast(
              res.stuckCount > 0
                ? `🚕 ${activeTaxiZone.label.toUpperCase()} PAID +$${earned}! (${res.stuckCount} stuck — dump hopper [Shift+Q] to deliver!)`
                : `🚕 ${activeTaxiZone.label.toUpperCase()} DROP-OFF PAID +$${earned}! (-10 Menace)`,
              'cash'
            );
          } else {
            hud.showToast(
              `⚠ Taxi fare couldn't climb out! Dump the entire hopper [Shift+Q] / [LB+X] at ${activeTaxiZone.label} to deliver!`,
              'info'
            );
          }
        } else {
          hud.showToast(`STOP AT ${activeTaxiZone.label.toUpperCase()} TO LET TAXI FARE OUT!`, 'info');
        }
      } else if (inSkiPatrolZone && hopperContents.hasRelevantPassengers('ski_patrol')) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'ski_patrol',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 170;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(res.incapacitatedCount > 0 ? 10 : -12);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('ski_patrol');
            audio.playTipDumpFanfare();
            audio.playCashRegister();
            spawnWorldPopup(`SKI PATROL! +$${earned}`, activeTelemetry.worldPosition, 'cyan');
            hud.showToast(
              res.stuckCount > 0
                ? `⛑️ SKI PATROL PAID +$${earned}! (${res.stuckCount} stuck — dump hopper [Shift+Q] to deliver!)`
                : `⛑️ SKI PATROL RESCUE PAID +$${earned}! (${res.escapedCount}/${res.relevantCount} treated — -12 Menace)`,
              'cash'
            );
          } else {
            hud.showToast(
              `⚠ Injured skier couldn't climb out! Dump the entire hopper [Shift+Q] / [LB+X] at Ski Patrol to deliver!`,
              'info'
            );
          }
        } else {
          hud.showToast('STOP AT SKI PATROL FIRST AID TO UNLOAD STRANDED SKIERS!', 'info');
        }
      } else if (
        inSummitLodgeZone &&
        hopperContents.hasRelevantPassengers('alpine_shuttle', 'summit')
      ) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'alpine_shuttle',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion,
            'summit'
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 205;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(res.incapacitatedCount > 0 ? 8 : -12);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('alpine_shuttle');
            audio.playTaxiBell();
            audio.playCashRegister();
            spawnWorldPopup(`SUMMIT VIP! +$${earned}`, activeTelemetry.worldPosition, 'gold');
            hud.showToast(
              res.stuckCount > 0
                ? `🏔️ SUMMIT VIP PAID +$${earned}! (${res.stuckCount} stuck — dump hopper [Shift+Q] to deliver!)`
                : `🏔️ SUMMIT APRÈS-SKI VIP SHUTTLE PAID +$${earned}! (-12 Menace)`,
              'cash'
            );
          } else {
            hud.showToast(
              `⚠ VIP skier couldn't climb out! Dump the entire hopper [Shift+Q] / [LB+X] at Summit Lodge to deliver!`,
              'info'
            );
          }
        } else {
          hud.showToast('STOP AT THE SUMMIT LODGE TO LET VIPS OUT!', 'info');
        }
      } else if (
        inChaletShuttleZone &&
        hopperContents.hasRelevantPassengers('alpine_shuttle', 'chalet')
      ) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'alpine_shuttle',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion,
            'chalet'
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 170;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(res.incapacitatedCount > 0 ? 8 : -10);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('alpine_shuttle');
            audio.playTaxiBell();
            audio.playCashRegister();
            spawnWorldPopup(`CHALET VIP! +$${earned}`, activeTelemetry.worldPosition, 'gold');
            hud.showToast(
              res.stuckCount > 0
                ? `☕ CHALET VIP PAID +$${earned}! (${res.stuckCount} stuck — dump hopper [Shift+Q] to deliver!)`
                : `☕ HOT CHOC CHALET VIP SHUTTLE PAID +$${earned}! (-10 Menace)`,
              'cash'
            );
          } else {
            hud.showToast(
              `⚠ VIP skier couldn't climb out! Dump the entire hopper [Shift+Q] / [LB+X] at Hot Choc Chalet to deliver!`,
              'info'
            );
          }
        } else {
          hud.showToast('STOP AT THE HOT CHOC CHALET TO LET VIPS OUT!', 'info');
        }
      } else if (inLaunchPadZone && hopperContents.hasRelevantPassengers('launch_pad')) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'launch_pad',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 260;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(res.incapacitatedCount > 0 ? 10 : -12);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('launch_pad');
            audio.playAlienChatter();
            audio.playCashRegister();
            spawnWorldPopup(`🪐 HOME ON XENON-9! +$${earned}`, activeTelemetry.worldPosition, 'cyan');
            hud.showToast(
              res.stuckCount > 0
                ? `🪐 ALIEN SMUGGLED HOME +$${earned}! (${res.stuckCount} stuck — dump hopper [Shift+Q] to deliver!)`
                : `🪐 SMUGGLED ALIEN(S) HOME TO PLANET XENON-9 +$${earned}! (-12 Menace)`,
              'cash'
            );
          } else {
            hud.showToast(
              `⚠ Alien couldn't climb out! Dump the entire hopper [Shift+Q] / [LB+X] on Planet Xenon-9 to deliver!`,
              'info'
            );
          }
        } else {
          hud.showToast('STOP ON THE PLANET XENON-9 ARRIVAL PLAZA TO LET ALIENS OUT!', 'info');
        }
      } else if (inContainmentZone && hopperContents.hasRelevantPassengers('containment')) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'containment',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 175;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(res.incapacitatedCount > 0 ? 10 : -10);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('containment');
            audio.playTaxiBell();
            audio.playCashRegister();
            spawnWorldPopup(`☢️ CONTAINED! +$${earned}`, activeTelemetry.worldPosition, 'gold');
            hud.showToast(
              res.stuckCount > 0
                ? `☢️ HAZMAT COURIER PAID +$${earned}! (${res.stuckCount} stuck — dump hopper [Shift+Q] to deliver!)`
                : `☢️ HAZMAT CONTAINMENT COURIER PAID +$${earned}! (-10 Menace)`,
              'cash'
            );
          } else {
            hud.showToast(
              `⚠ Scientist couldn't climb out! Dump the entire hopper [Shift+Q] / [LB+X] at Containment Bunker to deliver!`,
              'info'
            );
          }
        } else {
          hud.showToast('STOP AT CONTAINMENT BUNKER ALPHA TO LET SCIENTISTS OUT!', 'info');
        }
      } else if (inSmuggleDropZone && hopperContents.hasRelevantPassengers('smuggle_drop')) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'smuggle_drop',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 220;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(6);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('smuggle');
            audio.playCashRegister();
            spawnWorldPopup(`🕵️ SMUGGLED IN! +$${earned}`, activeTelemetry.worldPosition, 'gold');
            hud.showToast(
              res.stuckCount > 0
                ? `🕵️ SECRET DROP PAID +$${earned}! (${res.stuckCount} stuck — dump hopper [Shift+Q] to deliver!)`
                : `🕵️ CONSPIRACY NUTTER SMUGGLED INSIDE AREA 51! +$${earned}!`,
              'cash'
            );
          } else {
            hud.showToast(
              `⚠ Nutter couldn't climb out! Dump hopper [Shift+Q] / [LB+X] at the Secret Drop to deliver!`,
              'info'
            );
          }
        } else {
          hud.showToast('STOP AT THE SECRET DROP BEHIND HANGAR 18!', 'info');
        }
      } else if (inSecurityDropZone && hopperContents.hasRelevantPassengers('security_drop')) {
        if (activeTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'security_drop',
            activeTelemetry.worldPosition,
            activeTelemetry.worldQuaternion
          );
          if (res.escapedCount > 0) {
            const earned = res.escapedCount * 120;
            saveData.bankCash += earned;
            sideJobPayThisShift += earned;
            saveProgress(saveData);
            adjustMenace(-25);
            incrementObjective('side_jobs', 1);
            sideJobsManager.scheduleRespawn('smuggle');
            audio.playTaxiBell();
            audio.playCashRegister();
            spawnWorldPopup(`🕶️ SNITCHED! +$${earned}`, activeTelemetry.worldPosition, 'cyan');
            hud.showToast(
              `🕶️ TURNED IN ${res.escapedCount} CONSPIRACY NUTTER(S) TO BASE SECURITY! +$${earned} & -25 Menace!`,
              'cash'
            );
          } else {
            hud.showToast(
              `⚠ Nutter couldn't climb out! Dump hopper [Shift+Q] / [LB+X] at Base Security to turn them in!`,
              'info'
            );
          }
        } else {
          hud.showToast('STOP AT BASE SECURITY TURN-IN TO HAND OVER NUTTERS!', 'info');
        }
      }
    }

    // 9. Surface Detection & Calmer Lawn/Horn Triggers
    lawnDisturbCooldown = Math.max(0, lawnDisturbCooldown - dt);
    hornDisturbCooldown = Math.max(0, hornDisturbCooldown - dt);

    const tx = activeTelemetry.worldPosition.x;
    const tz = activeTelemetry.worldPosition.z;
    const lawnHouse = layout.getHouseLawnAt(tx, tz);
    const onIce = Boolean(!alpineManager.isTruckRidingLift() && layout.isOnIce?.(tx, tz));
    truckController.setSurface(onIce ? 'ice' : lawnHouse !== -1 ? 'lawn' : 'road');

    if (!onFootTelemetry.active && lawnHouse !== -1 && lawnDisturbCooldown <= 0 && activeTelemetry.speedKmh > 5) {
      lawnDisturbCooldown = 4.2;
      adjustMenace(1.5);
      localsManager.notifyDisturbance(lawnHouse, 'lawn_driven', activeTelemetry.worldPosition);
    }

    if (
      !onFootTelemetry.active &&
      activeTelemetry.isHonking &&
      !inSchoolZone &&
      !inHospitalZone &&
      !inLifeguardZone &&
      !activeTaxiZone &&
      !inSkiPatrolZone &&
      !inSummitLodgeZone &&
      !inChaletShuttleZone &&
      !inLaunchPadZone &&
      !inContainmentZone &&
      !inSmuggleDropZone &&
      !inSecurityDropZone &&
      (!wasHonking || hornDisturbCooldown <= 0)
    ) {
      hornDisturbCooldown = 3.2;
      area51Manager.notifyHorn(activeTelemetry.worldPosition, 26);
      for (const house of layout.houses) {
        const dx = house.housePos.x - tx;
        const dz = house.housePos.z - tz;
        if (dx * dx + dz * dz < 18 * 18) {
          localsManager.notifyDisturbance(house.index, 'horn', activeTelemetry.worldPosition);
        }
      }
    }
    wasHonking = activeTelemetry.isHonking;

    // 10. Procedural & Directional Audio
    audio.updateEngine(
      isPaused || insideBuilding || flyableUfo.isActive()
        ? 0
        : onFootTelemetry.active
          ? 0.06
          : activeTelemetry.rpmNormalized,
      onFootTelemetry.active || isPaused || insideBuilding || flyableUfo.isActive()
        ? 0
        : activeTelemetry.speedKmh
    );
    audio.setUfoHum(
      !isPaused && flyableUfo.isActive()
        ? Math.min(1, 0.35 + (activeTelemetry.speedKmh / 140) * 0.65)
        : 0
    );
    audio.setWoodChipperWhir(
      woodChipperActive && isDrivingBinTruck && !isPaused,
      Math.min(1, chipperLoadTimer * 1.4)
    );
    audio.setReverseBeep(isDrivingBinTruck && !isPaused && activeTelemetry.isReversing);
    const carHonking = borrowedVehicle.isActive() && !borrowedVehicle.isPoliceCar() && activeTelemetry.isHonking;
    audio.setHorn(!isPaused && isDrivingBinTruck && activeTelemetry.isHonking);
    audio.setVehicleHorn(!isPaused && carHonking, borrowedVehicle.getHornStyle());
    const vehicleHasTurbo = !borrowedVehicle.isActive() || borrowedVehicle.hasTurbo();
    audio.setTurboBoost(!onFootTelemetry.active && !isPaused && vehicleHasTurbo && activeTelemetry.isBoosting);
    audio.setHydraulicWhine(
      isDrivingBinTruck && !isPaused
        ? armTelemetry.isMoving
          ? 0.85
          : armTelemetry.isCompacting
            ? 1.0
            : 0
        : 0
    );

    const playerPoliceSiren = borrowedVehicle.isActive() && borrowedVehicle.isPoliceCar() && borrowedVehicle.isSirenOn();
    if (playerPoliceSiren && !isPaused) {
      audio.updatePoliceSiren(true, 1.5, 0);
    } else {
      const sirenState = trafficManager.getClosestSirenState(focusPos, activeTelemetry.rightDir);
      audio.updatePoliceSiren(!isPaused && !insideBuilding && sirenState.active, sirenState.distance, sirenState.pan);
    }
    audio.setBlackHoleHum(isPaused || insideBuilding ? 0 : blackHole.getHumIntensity(focusPos));
    audio.setJukeboxMusic(interiorManager.isJukeboxPlaying() && !isPaused);

    // 11. Exhaust smoke puffs
    updateExhaust(
      dt,
      activeTelemetry.rpmNormalized,
      activeTelemetry.isBoosting,
      isDrivingBinTruck && !isPaused
    );

    // 12. Update HUD, Radar Minimap, Speech Bubbles & World Popups
    const displayYaw = onFootTelemetry.active
      ? -onFootTelemetry.yaw + Math.PI
      : Math.atan2(-activeTelemetry.forwardDir.x, -activeTelemetry.forwardDir.z);

    for (let i = 0; i < binGrabbables.length; i++) {
      const b = binGrabbables[i];
      minimapBins[i].x = b.body.position.x;
      minimapBins[i].z = b.body.position.z;
      minimapBins[i].emptied = b.isEmptied;
    }

    const manifest = hopperContents.getManifest();
    const minimapTaxiZones = layout.taxiZones?.map((z) => ({
      x: z.center.x,
      z: z.center.z,
      badge: z.badge,
      highlighted: manifest.taxiDestinations.includes(z.id),
    }));

    const policeForce = trafficManager.getPoliceForceStatus();
    const hudState: GameHudState = {
      hopperFill: armTelemetry.hopperFill,
      compactedFloor: armTelemetry.compactedFloor,
      isFullyCompacted: armTelemetry.isFullyCompacted,
      compactedDensity: armTelemetry.compactedDensity,
      compactorTier: saveData.upgrades.compactorTier,
      blackHoleInHopper: blackHole.isInHopper(),
      blackHoleCountdown: blackHole.getHopperCountdown(),
      hopperManifest: manifest,
      cash: saveData.bankCash,
      debt: saveData.debt,
      drunkLevel,
      radiationLevel,
      geigerActive: radiationLevel >= 10 || stargateRadTimer > 0 || hopperHasRadioactive || (manifest.hazmatScientists ?? 0) > 0,
      isVomiting: vomitTimer > 0,
      indoorActivityLabel: onFootTelemetry.active ? onFootPlayer.getActivityLabel() : null,
      menace,
      speedKmh: onFootTelemetry.active ? onFootTelemetry.speedKmh : activeTelemetry.speedKmh,
      isReversing: !onFootTelemetry.active && activeTelemetry.isReversing,
      boostLevel: activeTelemetry.boostLevel,
      isBoosting: !onFootTelemetry.active && activeTelemetry.isBoosting,
      comboCount,
      comboTimerRatio: comboCount > 0 ? comboTimer / COMBO_WINDOW_SEC : 0,
      timeOfDay: atmosphere.getMode(),
      shiftClockLabel: atmosphere.getShiftClockLabel(),
      tipClosedForNight,
      cameraMode: activeTelemetry.cameraMode,
      armPhase: armTelemetry.phase,
      targetedLabel:
        isDrivingBinTruck && armTelemetry.targetedEntity
          ? armTelemetry.targetedEntity.label
          : null,
      heldLabel:
        isDrivingBinTruck && armTelemetry.heldEntity
          ? armTelemetry.heldEntity.label
          : null,
      leftTargetedLabel:
        isDrivingBinTruck && armTelemetry.leftTargetedEntity
          ? armTelemetry.leftTargetedEntity.label
          : null,
      leftHeldLabel:
        isDrivingBinTruck && armTelemetry.leftHeldEntity
          ? armTelemetry.leftHeldEntity.label
          : null,
      inTipZone,
      inDepotZone,
      inSchoolZone,
      inHospitalZone,
      inLifeguardZone,
      inTaxiZoneLabel: activeTaxiZone ? activeTaxiZone.label : null,
      inSkiPatrolZone,
      inSummitLodgeZone,
      inChaletShuttleZone,
      inLaunchPadZone,
      inContainmentZone,
      inSmuggleDropZone,
      inSecurityDropZone,
      isFlyingUfo: flyableUfo.isActive(),
      canBoardUfo: canBoardUfoNow,
      ufoAltitude: flyableUfo.isActive() ? Math.round(flyableUfo.getAltitude()) : undefined,
      ufoCargoFill: flyableUfo.isActive() ? Math.round(flyableUfo.getCargoFill()) : undefined,
      ufoCargoCount: flyableUfo.isActive() ? flyableUfo.getCargoCount() : undefined,
      area51Prompt: area51InteractPrompt,
      singularityBlueprintsStolen: Boolean(saveData.singularityBlueprintsStolen),
      energyWeaponTechStolen: Boolean(saveData.energyWeaponTechStolen),
      ufoTractorBlueprintsStolen: Boolean(saveData.ufoTractorBlueprintsStolen),
      isOnAlienPlanet,
      armBeamMode: armSystem.getBeamMode(),
      armMultiDeployed: armSystem.isMultiArmDeployed(),
      armBeamAiming: armSystem.isBeamAiming(),
      quadClimbing: armSystem.isQuadClimbing(),
      wheelBinPrompt,
      isWheelingBin: onFootPlayer.isWheelingBin() || carriedInteriorBin !== null,
      changeRoomPrompt: nearbyChangeRoom ? `🧥 [E] Open ${nearbyChangeRoom.label}` : null,
      equippedOutfit: saveData.equippedOutfit ?? 'default',
      ridingSkiLift: alpineManager.isTruckRidingLift(),
      onIce,
      inServoZone,
      isPaused,
      showArmRangeCircles: userSettings.showArmRangeCircles,
      bloodAndGore: userSettings.bloodAndGore,
      hasTurboBoost: !borrowedVehicle.isActive() || borrowedVehicle.hasTurbo(),
      truckHp: truckController.getTruckHp(),
      truckMaxHp: truckController.getTruckMaxHp(),
      drivingVehicleLabel: borrowedVehicle.isActive() ? borrowedVehicle.getVehicleLabel() : null,
      drivingVehicleHp: borrowedVehicle.isActive() ? borrowedVehicle.getHp() : undefined,
      drivingVehicleMaxHp: borrowedVehicle.isActive() ? borrowedVehicle.getMaxHp() : undefined,
      canHijackVehicleLabel: preferHijackCar && nearbyDriveableVehicle ? nearbyDriveableVehicle.label : null,
      isDrivingPoliceCar: borrowedVehicle.isActive() && borrowedVehicle.isPoliceCar(),
      policeSirenOn: borrowedVehicle.isActive() && borrowedVehicle.isSirenOn(),
      isOnFoot: onFootTelemetry.active,
      isSwimming: onFootTelemetry.isSwimming,
      isSubmerged: isDrivingBinTruck && truckSubmersionRatio > 0.5,
      amphibiousUnlocked: saveData.upgrades.amphibiousUnlocked >= 1,
      isHidden: onFootTelemetry.isHidden,
      inJail: jailedInside,
      jailPrompt: null,
      isInsideBuilding: insideBuilding,
      interiorLabel: interiorManager.getCurrentLabel(),
      doorwayPrompt: nearbyDoorway ? `🚪 [E] Enter ${nearbyDoorway.label}` : null,
      interiorPrompt: insideBuilding ? interiorManager.getInteriorPrompt(onFootTelemetry.worldPosition) : null,
      interiorFadeAlpha: interiorManager.getFadeAlpha(),
      playerHp: onFootTelemetry.hp,
      playerMaxHp: onFootTelemetry.maxHp,
      playerStamina: onFootTelemetry.stamina,
      playerMaxStamina: onFootTelemetry.maxStamina,
      canBribeWitnessCost: nearbyWitness ? WITNESS_BRIBE_COST : null,
      witnessCallingCount: localsManager.getActiveWitnessCount(),
      canEnterTruck: canEnterTruckNow && !preferHijackCar,
      isMechMode: mechController.isActive(),
      mechUnlocked: saveData.upgrades.mechUnlocked >= 1,
      mechJetpackUnlocked: saveData.upgrades.mechJetpackUnlocked >= 1,
      mechJetpackFuel: mechController.getJetpackFuel(),
      woodChipperUnlocked: saveData.upgrades.woodChipperUnlocked >= 1,
      woodChipperActive: woodChipperActive && saveData.upgrades.woodChipperUnlocked >= 1,
      radioDropUnlocked: saveData.upgrades.radioDropUnlocked >= 1,
      radioDropCooldown: radioSkyDrop.getCooldown(),
      armTier: saveData.upgrades.armTier,
      binsCollected: binsEmptied,
      totalTownBins,
      neighborhoodName: isOnAlienPlanet ? '🪐 Planet Xenon-9 (Stargate)' : layout.neighborhoodName,
      policeActive: trafficManager.isPoliceActive(),
      policeCount: trafficManager.getPoliceCount(),
      policeForceRemaining: policeForce.remaining,
      policeForceTotal: policeForce.total,
      policeExhausted: policeForce.exhausted,
      policeArrestProgress: trafficManager.getArrestProgress(),
      policeGrabbingCount: trafficManager.getGrabbingOfficerCount(),
      gamepadConnected: truckController.isGamepadConnected(),
      audioMuted: audio.isMuted(),
      bloomEnabled: postFx.isEnabled(),
      graphicsQuality: userSettings.graphicsQuality,
      showFpsCounter: userSettings.showFpsCounter,
      fps: Math.round(fpsSmoothed),
      objectives,
      shiftSummary: null,
      tipDumpModal: null,
      depotModal,
      upgradeShopModal,
      minimap: {
        worldHalfExtent: layout.worldHalfExtent,
        truckX: focusX,
        truckZ: focusZ,
        truckYaw: displayYaw,
        tipX: layout.tipZone.center.x,
        tipZ: layout.tipZone.center.z,
        depotX: layout.depotZone.center.x,
        depotZ: layout.depotZone.center.z,
        policeStationX: layout.policeStation.center.x,
        policeStationZ: layout.policeStation.center.z,
        schoolX: layout.hasSchool ? layout.schoolZone.center.x : undefined,
        schoolZ: layout.hasSchool ? layout.schoolZone.center.z : undefined,
        hospitalX: layout.hasHospital ? layout.hospitalZone.center.x : undefined,
        hospitalZ: layout.hasHospital ? layout.hospitalZone.center.z : undefined,
        lifeguardX: layout.lifeguardZone?.center.x,
        lifeguardZ: layout.lifeguardZone?.center.z,
        oceanShoreX: layout.ocean?.enabled ? layout.ocean.shoreX : undefined,
        alpineSlopeX: layout.alpine?.enabled ? layout.alpine.slopeStartX : undefined,
        skiPatrolX: layout.skiPatrolZone?.center.x,
        skiPatrolZ: layout.skiPatrolZone?.center.z,
        summitLodgeX: layout.summitLodgeZone?.center.x,
        summitLodgeZ: layout.summitLodgeZone?.center.z,
        chaletShuttleX: layout.chaletShuttleZone?.center.x,
        chaletShuttleZ: layout.chaletShuttleZone?.center.z,
        skiLiftBaseX: layout.alpine?.enabled ? layout.alpine.liftBasePos.x : undefined,
        skiLiftBaseZ: layout.alpine?.enabled ? layout.alpine.liftBasePos.z : undefined,
        launchPadX: layout.launchPadZone?.center.x,
        launchPadZ: layout.launchPadZone?.center.z,
        containmentX: layout.containmentZone?.center.x,
        containmentZ: layout.containmentZone?.center.z,
        smuggleDropX: layout.area51?.smuggleDropZone.center.x,
        smuggleDropZ: layout.area51?.smuggleDropZone.center.z,
        securityDropX: layout.area51?.securityDropZone.center.x,
        securityDropZ: layout.area51?.securityDropZone.center.z,
        stargateAX: layout.area51?.stargateA.x,
        stargateAZ: layout.area51?.stargateA.z,
        stargateBX: layout.area51?.stargateB.x,
        stargateBZ: layout.area51?.stargateB.z,
        blackHoleGenX: layout.area51?.blackHoleGenPos.x,
        blackHoleGenZ: layout.area51?.blackHoleGenPos.z,
        energyLabX: layout.area51?.energyBeamPos.x,
        energyLabZ: layout.area51?.energyBeamPos.z,
        onAlienPlanet: isOnAlienPlanet,
        alienPlanetCenterX: layout.area51?.alienPlanet?.centerX,
        alienPlanetCenterZ: layout.area51?.alienPlanet?.centerZ,
        alienPlanetHalfExtent: layout.area51?.alienPlanet?.halfExtent,
        ufoX: layout.area51?.enabled ? flyableUfo.getWorldPosition().x : undefined,
        ufoZ: layout.area51?.enabled ? flyableUfo.getWorldPosition().z : undefined,
        securityFenceZ: layout.area51?.enabled ? layout.area51.securityFenceZ : undefined,
        hangars: layout.area51?.enabled
          ? layout.area51.hangars.map((h) => ({
              x: h.centerX,
              z: h.centerZ,
              w: h.roadAxis === 'x' ? h.length : h.width,
              d: h.roadAxis === 'x' ? h.width : h.length,
            }))
          : undefined,
        taxiZones: minimapTaxiZones,
        blackHole: blackHole.getClosestPosition(focusPos),
        waypoint: waypointBeacon.getPosition(),
        parkedTruckX: onFootTelemetry.active || borrowedVehicle.isActive() ? truckBody.position.x : undefined,
        parkedTruckZ: onFootTelemetry.active || borrowedVehicle.isActive() ? truckBody.position.z : undefined,
        servoX: layout.servoZone.center.x,
        servoZ: layout.servoZone.center.z,
        roadSegments: layout.roadSegments,
        bins: minimapBins,
        police: trafficManager.getPolicePositions(),
        passengers: sideJobsManager.getWaitingMinimapMarkers(),
      },
    };

    combinedBubbles.length = 0;
    const localBubbles = localsManager.getActiveBubbles();
    for (let i = 0; i < localBubbles.length; i++) combinedBubbles.push(localBubbles[i]);
    const trafficBubbles = trafficManager.getActiveBubbles();
    for (let i = 0; i < trafficBubbles.length; i++) combinedBubbles.push(trafficBubbles[i]);
    const jobBubbles = sideJobsManager.getActiveBubbles();
    for (let i = 0; i < jobBubbles.length; i++) combinedBubbles.push(jobBubbles[i]);
    const hopperBubbles = hopperContents.getActiveBubbles();
    for (let i = 0; i < hopperBubbles.length; i++) combinedBubbles.push(hopperBubbles[i]);
    const cyclistBubbles = cyclistsManager.getActiveBubbles();
    for (let i = 0; i < cyclistBubbles.length; i++) combinedBubbles.push(cyclistBubbles[i]);
    const alpineBubbles = alpineManager.getActiveBubbles();
    for (let i = 0; i < alpineBubbles.length; i++) combinedBubbles.push(alpineBubbles[i]);
    const area51Bubbles = area51Manager.getActiveBubbles();
    for (let i = 0; i < area51Bubbles.length; i++) combinedBubbles.push(area51Bubbles[i]);
    const tipWorkerBubbles = tipWorkers.getActiveBubbles();
    for (let i = 0; i < tipWorkerBubbles.length; i++) combinedBubbles.push(tipWorkerBubbles[i]);
    const interiorBubbles = interiorManager.getActiveBubbles();
    for (let i = 0; i < interiorBubbles.length; i++) combinedBubbles.push(interiorBubbles[i]);

    hud.update(hudState);
    hud.updateSpeechBubbles(combinedBubbles, camera);
    hud.updateWorldPopups(activePopups, camera);

    // 13. Throttled Shadow Map Update & Scene Render
    shadowFrameCounter++;
    if (
      activePreset.shadowsEnabled &&
      activePreset.shadowUpdateInterval > 1 &&
      shadowFrameCounter % activePreset.shadowUpdateInterval === 0
    ) {
      renderer.shadowMap.needsUpdate = true;
    }
    postFx.render();
  }

  requestAnimationFrame(animate);
}

bootstrap();
