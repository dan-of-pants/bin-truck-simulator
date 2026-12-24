import './style.css';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import {
  type GameHudState,
  type GrabbableEntity,
  type ShiftObjective,
  type ShiftSummaryData,
  type SpeechBubbleSource,
  type WorldPopupSource,
} from './types';
import { createTruckModel } from './truck/model';
import { TruckController } from './truck/chassis';
import { HydraulicArmSystem } from './truck/arm';
import { HopperContentsManager } from './truck/hopper';
import { createSuburb } from './world/suburb';
import { PropsManager } from './world/props';
import { LocalsManager } from './world/locals';
import { DestructiblesManager } from './world/destructibles';
import { TrafficAndPoliceManager } from './world/traffic';
import { SuburbanSpecialsManager } from './world/specials';
import { SideJobsManager } from './world/jobs';
import { AtmosphereController } from './world/atmosphere';
import { ProceduralAudioSynth } from './audio/synth';
import { HudOverlay } from './ui/hud';
import { PostFxPipeline } from './render/postfx';
import { deduplicateSceneMaterials } from './utils/optimize';

function computeMenaceRank(menace: number): string {
  if (menace < 20) return 'Model Citizen';
  if (menace < 40) return 'Kerb Nuance';
  if (menace < 60) return 'Bin Bandit';
  if (menace < 80) return 'Council Nightmare';
  return 'Suburban Menace';
}

interface ExhaustPuff {
  mesh: THREE.Mesh;
  active: boolean;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
}

const COMBO_WINDOW_SEC = 5.5;

function bootstrap(): void {
  const appEl = document.getElementById('app');
  const hudEl = document.getElementById('hud-root');
  if (!appEl || !hudEl) {
    throw new Error('Missing #app or #hud-root container elements.');
  }

  // --- Three.js Scene, Camera & Renderer ---
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x98d8ff);
  scene.fog = new THREE.Fog(0x98d8ff, 155, 360);

  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.2,
    520
  );

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  appEl.appendChild(renderer.domElement);

  // Sunny suburban lighting (managed dynamically by AtmosphereController)
  const hemiLight = new THREE.HemisphereLight(0xfff9e6, 0x6ba353, 0.88);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff4d6, 1.48);
  sunLight.position.set(48, 82, 36);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 1024;
  sunLight.shadow.mapSize.height = 1024;
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 230;
  const shadowExtent = 54;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.bias = -0.0006;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const atmosphere = new AtmosphereController(scene, hemiLight, sunLight, renderer);
  const postFx = new PostFxPipeline(renderer, scene, camera);

  // --- cannon-es Physics World ---
  const world = new CANNON.World({
    gravity: new CANNON.Vec3(0, -14.5, 0),
  });
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.allowSleep = true;
  (world.solver as CANNON.GSSolver).iterations = 10;

  const groundMaterial = new CANNON.Material('ground');
  const truckMaterial = new CANNON.Material('truck');
  const propMaterial = new CANNON.Material('prop');
  const vehicleMaterial = new CANNON.Material('vehicle');

  // Zero ground-wheel contact friction for vehicles (chassis.ts & traffic.ts manage tire grip)
  world.addContactMaterial(
    new CANNON.ContactMaterial(groundMaterial, truckMaterial, {
      friction: 0.0,
      restitution: 0.02,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(groundMaterial, vehicleMaterial, {
      friction: 0.0,
      restitution: 0.05,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(truckMaterial, vehicleMaterial, {
      friction: 0.25,
      restitution: 0.42,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(vehicleMaterial, vehicleMaterial, {
      friction: 0.28,
      restitution: 0.35,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(groundMaterial, propMaterial, {
      friction: 0.48,
      restitution: 0.28,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(truckMaterial, propMaterial, {
      friction: 0.22,
      restitution: 0.36,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(vehicleMaterial, propMaterial, {
      friction: 0.24,
      restitution: 0.35,
    })
  );
  world.addContactMaterial(
    new CANNON.ContactMaterial(propMaterial, propMaterial, {
      friction: 0.4,
      restitution: 0.25,
    })
  );

  // --- Audio & HUD ---
  const audio = new ProceduralAudioSynth();
  let audioUnlocked = false;

  // --- Shift State, Chaos Combo & 3D World Popups ---
  let officialPay = 0;
  let mischiefBonus = 0;
  let menace = 0;
  let binsEmptied = 0;
  let localsBinned = 0;
  let propsStolen = 0;
  let structuresSmashed = 0;
  let shiftSummary: ShiftSummaryData | null = null;

  let comboCount = 0;
  let comboTimer = 0;
  let popupCounter = 0;
  let dropOffCooldown = 0;
  const activePopups: WorldPopupSource[] = [];

  const objectives: ShiftObjective[] = [
    { id: 'empty_bins', label: 'Empty 8 Wheelie Bins', current: 0, target: 8, completed: false, isMischief: false },
    { id: 'side_jobs', label: 'Complete 2 Side Jobs (School / Hospital)', current: 0, target: 2, completed: false, isMischief: false },
    { id: 'bin_locals', label: 'Bin 2 Grumpy Locals', current: 0, target: 2, completed: false, isMischief: true },
    { id: 'steal_gnomes', label: 'Steal 3 Garden Gnomes', current: 0, target: 3, completed: false, isMischief: true },
    { id: 'knock_bins', label: 'Knock Over 4 Bins', current: 0, target: 4, completed: false, isMischief: true },
    { id: 'wreck_stuff', label: 'Smash 6 Trees, Lamps or Houses', current: 0, target: 6, completed: false, isMischief: true },
    { id: 'yeet_props', label: 'Yeet 3 Items Mid-Swing', current: 0, target: 3, completed: false, isMischief: true },
    { id: 'dump_tip', label: 'Dump Load at the Tip Zone', current: 0, target: 1, completed: false, isMischief: false },
  ];

  const hud = new HudOverlay(hudEl, {
    onToggleMute: () => {
      unlockAudio();
      audio.setMuted(!audio.isMuted());
    },
    onCycleTimeOfDay: () => {
      unlockAudio();
      const next = atmosphere.cycleMode();
      hud.showToast(
        `Sky: ${next === 'day' ? 'Sunny Day' : next === 'sunset' ? 'Golden Sunset' : 'Neon Night'}`,
        'info'
      );
    },
    onToggleBloom: () => {
      postFx.setEnabled(!postFx.isEnabled());
      hud.showToast(`Bloom: ${postFx.isEnabled() ? 'ON' : 'OFF'}`, 'info');
    },
    onContinueShift: () => {
      shiftSummary = null;
    },
    onRestartShift: () => {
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

  function registerComboAction(baseBonus: number, isOfficial: boolean): number {
    comboCount = Math.min(20, comboCount + 1);
    comboTimer = COMBO_WINDOW_SEC;
    if (comboCount >= 2) {
      audio.playComboChime(comboCount);
    }
    const mult = Math.min(3.0, 1 + (comboCount - 1) * 0.25);
    const totalAward = Math.round(baseBonus * mult);
    if (isOfficial) {
      officialPay += totalAward;
    } else {
      mischiefBonus += totalAward;
    }
    return totalAward;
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

  // --- World: Expanded Suburb + School & Hospital, Destructibles, Specials, Jobs, Props, Locals & Traffic/Police ---
  const layout = createSuburb(scene, world, groundMaterial);

  const truckRig = createTruckModel();
  const spawnGroundPos = new THREE.Vector3(
    layout.truckSpawnPos.x,
    0.05,
    layout.truckSpawnPos.z
  );
  const truckController = new TruckController(
    scene,
    world,
    truckRig,
    spawnGroundPos,
    layout.truckSpawnYaw,
    truckMaterial,
    {
      onAirtimeLanded: (airSeconds, pos) => {
        const base = Math.round(35 + airSeconds * 45);
        const earned = registerComboAction(base, false);
        adjustMenace(3);
        audio.playCashRegister();
        spawnWorldPopup(`BIG AIR ${airSeconds.toFixed(1)}s! +$${earned}`, pos, 'cyan');
        hud.showToast(`BIG AIR! ${airSeconds.toFixed(1)}s Airtime +$${earned}`, 'cash');
      },
    }
  );

  // Track first-time mischief notifications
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
      localsBinned += 1;
      const isCop = entity.kind === 'police_officer';
      const earned = registerComboAction(isCop ? 100 : 50, false);
      adjustMenace(isCop ? 18 : 14);
      incrementObjective('bin_locals', 1);
      const p = truckController.getBody().position;
      spawnWorldPopup(
        isCop ? `COP BINNED! +$${earned}` : `LOCAL BINNED! +$${earned}`,
        new THREE.Vector3(p.x, p.y + 1.2, p.z),
        'red'
      );
      hud.showToast(
        isCop
          ? `🚨 +$${earned} LEGENDARY MENACE! ${entity.label} Binned!`
          : `+$${earned} MENACE! ${entity.label} Binned!`,
        'menace'
      );
      audio.playAngryGibberish(true);
    },
    onProjectileHitTruck: (pos, damageBounce) => {
      audio.playProjectileHit();
      truckController.triggerHopperBounce(damageBounce);
      truckController.triggerCameraShake(0.24, 0.22);
      spawnWorldPopup('BONK!', pos, 'red');
      if (projectileToastCooldown <= 0) {
        projectileToastCooldown = 3.0;
        hud.showToast('BONK! Angry local hurled rubbish at the truck!', 'info');
      }
    },
  });

  const sideJobsManager = new SideJobsManager(scene, world, layout, propMaterial, {
    onPassengerSpeak: (_bubble, isPanic) => {
      audio.playAngryGibberish(isPanic);
    },
    onPassengerPickedUp: (entity) => {
      if (entity.kind === 'school_child') {
        hud.showToast('SCHOOL KID LOADED! Drive to Sunnyvale School (Yellow) & Honk!', 'info');
      } else if (entity.kind === 'patient') {
        hud.showToast('PATIENT LOADED! Rush to Suburb Hospital (+) & Honk!', 'info');
      }
    },
  });

  const propsManager = new PropsManager(scene, world, layout, propMaterial, {
    onBinTipped: (entity) => {
      if (tippedBinIds.has(entity.id)) return;
      tippedBinIds.add(entity.id);
      adjustMenace(4);
      registerComboAction(10, false);
      incrementObjective('knock_bins', 1);
      const bPos = new THREE.Vector3(
        entity.body.position.x,
        entity.body.position.y,
        entity.body.position.z
      );
      spawnWorldPopup('BIN SPILLED! +4', bPos, 'red');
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
      propsStolen += 1;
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

  const specialsManager = new SuburbanSpecialsManager(scene, world, layout, propMaterial, {
    onHydrantErupt: (pos) => {
      const earned = registerComboAction(25, false);
      adjustMenace(5);
      audio.playHydrantGeyser();
      truckController.triggerCameraShake(0.35, 0.28);
      spawnWorldPopup(`GEYSER! +$${earned}`, pos, 'cyan');
      hud.showToast(`HYDRANT BUSTED! +$${earned}`, 'menace');
    },
    onHydrantLaunch: (pos) => {
      audio.playHydrantGeyser();
      spawnWorldPopup('SPLASH LAUNCH!', pos, 'cyan');
    },
    onTrampolineBoing: (pos, isTruck) => {
      audio.playTrampolineBoing();
      if (isTruck) {
        truckController.triggerCameraShake(0.3, 0.22);
        const earned = registerComboAction(20, false);
        spawnWorldPopup(`BOING! +$${earned}`, pos, 'cyan');
      } else {
        spawnWorldPopup('BOING!', pos, 'green');
      }
    },
    onBbqExplode: (pos) => {
      const earned = registerComboAction(45, false);
      adjustMenace(10);
      audio.playExplosion();
      truckController.triggerCameraShake(0.75, 0.45);
      truckController.triggerHopperBounce(1.3);
      spawnWorldPopup(`KABOOM! +$${earned}`, pos, 'red');
      hud.showToast(`BBQ KABOOM! +$${earned}`, 'menace');
    },
    onIbisSquawk: () => {
      audio.playIbisSquawk();
    },
    onIbisHoppered: (_entity) => {
      const earned = registerComboAction(45, false);
      adjustMenace(6);
      audio.playIbisSquawk();
      const p = truckController.getBody().position;
      spawnWorldPopup(`BIN CHICKEN! +$${earned}`, new THREE.Vector3(p.x, p.y + 1.4, p.z), 'gold');
      hud.showToast(`BIN CHICKEN WRANGLER! +$${earned}`, 'menace');
    },
  });

  const destructiblesManager = new DestructiblesManager(
    scene,
    world,
    layout,
    propMaterial,
    {
      onDestroyed: (kind, pos, houseIndex) => {
        structuresSmashed += 1;
        incrementObjective('wreck_stuff', 1);
        if (kind === 'fence') {
          const earned = registerComboAction(10, false);
          adjustMenace(2);
          spawnWorldPopup(`FENCE SMASH! +$${earned}`, pos, 'gold');
        } else if (kind === 'lamp') {
          const earned = registerComboAction(15, false);
          adjustMenace(4);
          truckController.triggerCameraShake(0.28, 0.22);
          spawnWorldPopup(`LAMP SNAPPED! +$${earned}`, pos, 'gold');
          hud.showToast(`+$${earned} LAMP POST SNAPPED!`, 'menace');
        } else if (kind === 'tree') {
          const earned = registerComboAction(15, false);
          adjustMenace(4);
          truckController.triggerCameraShake(0.35, 0.26);
          spawnWorldPopup(`TIMBER! +$${earned}`, pos, 'green');
          hud.showToast(`+$${earned} TIMBER! TREE FELLED!`, 'menace');
        } else if (kind === 'house') {
          const earned = registerComboAction(60, false);
          adjustMenace(15);
          truckController.triggerCameraShake(0.85, 0.52);
          spawnWorldPopup(`HOUSE DEMOLISHED! +$${earned}`, pos, 'red');
          hud.showToast(`+$${earned} HOUSE DEMOLISHED! +15 MENACE!`, 'menace');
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
      onHouseDamaged: (houseIndex, pos, collapsed) => {
        truckController.triggerHopperBounce(collapsed ? 1.45 : 0.8);
        truckController.triggerCameraShake(collapsed ? 0.85 : 0.42, collapsed ? 0.5 : 0.28);
        const p = truckController.getBody().position;
        const truckPos = new THREE.Vector3(p.x, p.y, p.z);
        localsManager.notifyDisturbance(houseIndex, 'lawn_driven', truckPos);
        if (collapsed) {
          const spawnOut = pos.clone().add(new THREE.Vector3(0, 0.2, 0));
          const dirToTruck = truckPos.clone().sub(pos);
          dirToTruck.y = 0;
          if (dirToTruck.lengthSq() > 0.1) {
            dirToTruck.normalize();
            spawnOut.addScaledVector(dirToTruck, 5.5);
          }
          const homeowner = localsManager.spawnAngryLocal(spawnOut, {
            label: 'Outraged Homeowner',
            quote: 'MY MORTGAGE!! WHO DRIVES THROUGH A LIVING ROOM?!',
            truckPos,
            houseIndex,
          });
          dynamicGrabbables.push(homeowner);
        }
      },
      onCrashImpact: (kind, intensity) => {
        audio.playCrash(kind, intensity);
      },
    }
  );

  const trafficManager = new TrafficAndPoliceManager(
    scene,
    world,
    layout,
    vehicleMaterial,
    {
      onVehicleCrash: (pos, intensity, isPolice) => {
        audio.playCrash('car', intensity);
        truckController.triggerHopperBounce(0.45 + intensity * 0.55);
        truckController.triggerCameraShake(0.25 + intensity * 0.45, 0.3);
        const earned = registerComboAction(isPolice ? 40 : 15, false);
        adjustMenace(isPolice ? 8 : 4);
        spawnWorldPopup(
          isPolice ? `COP RAM! +$${earned}` : `FENDER BENDER! +$${earned}`,
          pos,
          isPolice ? 'red' : 'gold'
        );
      },
      onCarHorn: () => {
        audio.playCarHorn();
      },
      onDriverEject: (pos, driverLabel, quote, truckPos) => {
        const driver = localsManager.spawnAngryLocal(pos, {
          label: driverLabel,
          quote,
          truckPos,
        });
        dynamicGrabbables.push(driver);
        adjustMenace(4);
        hud.showToast(`${driverLabel.toUpperCase()} GOT OUT FURIOUS!`, 'menace');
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
      onOfficerDeploy: (pos, truckPos) => {
        const officer = localsManager.spawnAngryLocal(pos, {
          label: 'Officer Sarge',
          quote: 'FREEZE, BIN BANDIT! STEP AWAY FROM THE CLAW!',
          truckPos,
          isPoliceOfficer: true,
        });
        dynamicGrabbables.push(officer);
        hud.showToast('🚨 OFFICER ON FOOT — OUTRUN OR BIN HIM!', 'menace');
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
      onCouncilFine: (amount, reason) => {
        const total = officialPay + mischiefBonus;
        const deduct = Math.min(total, amount);
        if (officialPay >= deduct) {
          officialPay -= deduct;
        } else {
          const rem = deduct - officialPay;
          officialPay = 0;
          mischiefBonus = Math.max(0, mischiefBonus - rem);
        }
        menace = Math.max(32, menace - 25);
        comboCount = 0;
        comboTimer = 0;
        hud.showToast(`🚨 ${reason}: -$${amount}!`, 'menace');
        audio.playCompactorMaxed();
      },
    }
  );

  // --- Physical Visible Hopper Contents Manager ---
  const hopperContents = new HopperContentsManager(scene, truckRig, {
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
  });

  // --- Hydraulic Arm & Compactor ---
  const armSystem = new HydraulicArmSystem(
    scene,
    world,
    truckController.getBody(),
    truckRig,
    {
      onGrab: () => {
        audio.playGrabClank();
      },
      onBinEmptied: (entity, _fillAdded) => {
        binsEmptied += 1;
        const pay = entity.cashValue > 0 ? entity.cashValue : 25;
        const earned = registerComboAction(pay, true);
        // Proper civic duty lowers menace!
        adjustMenace(-6);
        incrementObjective('empty_bins', 1);
        const p = truckController.getBody().position;
        spawnWorldPopup(`+$${earned} (-6 MENACE)`, new THREE.Vector3(p.x, p.y + 1.5, p.z), 'green');
        hud.showToast(`+$${earned} ${entity.label} Emptied! (-6 Menace)`, 'cash');
        audio.playCashRegister();
        audio.playRubbishSpill();
      },
      onEntityHoppered: (entity) => {
        audio.playBinClatter(0.95);
        if (
          entity.kind !== 'local' &&
          entity.kind !== 'police_officer' &&
          entity.kind !== 'ibis' &&
          entity.kind !== 'school_child' &&
          entity.kind !== 'patient'
        ) {
          const bonus = entity.cashValue > 0 ? entity.cashValue : 15;
          const earned = registerComboAction(bonus, false);
          adjustMenace(entity.menaceValue > 0 ? Math.ceil(entity.menaceValue * 0.5) : 4);
          const p = truckController.getBody().position;
          spawnWorldPopup(`+$${earned} HOPPER'D!`, new THREE.Vector3(p.x, p.y + 1.5, p.z), 'gold');
          hud.showToast(`+$${earned} ${entity.label} Hopper'd!`, 'menace');
        }
      },
      onYeet: (entity, launchSpeed) => {
        const earned = registerComboAction(15, false);
        adjustMenace(3);
        incrementObjective('yeet_props', 1);
        audio.playYeetWhoosh();
        const pos = new THREE.Vector3(
          entity.body.position.x,
          entity.body.position.y,
          entity.body.position.z
        );
        spawnWorldPopup(`YEET! +$${earned}`, pos, 'cyan');
        hud.showToast(`YEET! ${entity.label} (${Math.round(launchSpeed * 3.6)} km/h)`, 'menace');
      },
      onCompact: (reducedFill, hadNonBinItem) => {
        audio.playCompactorCrunch(hadNonBinItem);
        truckController.triggerCameraShake(hadNonBinItem ? 0.35 : 0.16, 0.22);
        if (hadNonBinItem) {
          const earned = registerComboAction(20, false);
          adjustMenace(5);
          hud.showToast(`CRUNCH-BOING! +$${earned} Contraband Squished!`, 'menace');
        } else if (reducedFill > 0) {
          hud.showToast(`Compacted! Freed ${Math.round(reducedFill)}% hopper space`, 'info');
        }
      },
      onCompactorMaxed: () => {
        audio.playCompactorMaxed();
        hud.showToast('PACKED SOLID! Drive to the TIP to dump!', 'info');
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
    },
    hopperContents
  );

  // Base static-list grabbables (bins + props + BBQs + ibises + initial locals)
  const baseGrabbables: GrabbableEntity[] = [
    ...propsManager.getGrabbables(),
    ...specialsManager.getGrabbables(),
    ...localsManager.getGrabbables(),
  ];
  const binGrabbables = propsManager.getGrabbables().filter((g) => g.isBin);
  const minimapBins = binGrabbables.map((b) => ({
    x: b.body.position.x,
    z: b.body.position.z,
    emptied: b.isEmptied,
  }));

  // Deduplicate static materials across the full scene graph once after world construction
  const dynamicMats = new Set<THREE.Material>([
    ...truckRig.reverseLightMats,
    ...truckRig.brakeLightMats,
    ...(truckRig.headlightMats ?? []),
  ]);
  deduplicateSceneMaterials(scene, dynamicMats);

  // Reusable per-frame combined arrays
  const combinedGrabbables: GrabbableEntity[] = [];
  const combinedBubbles: SpeechBubbleSource[] = [];
  const truckVelTmp = new THREE.Vector3();

  // --- Lightweight Exhaust Puff Pool ---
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
    exhaustPuffs.push({
      mesh,
      active: false,
      vel: new THREE.Vector3(),
      age: 0,
      maxAge: 0.8,
    });
  }
  let exhaustSpawnTimer = 0;
  let exhaustCursor = 0;
  const exhaustWorldTmp = new THREE.Vector3();

  function updateExhaust(dt: number, rpm: number, isBoosting: boolean): void {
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

  // --- Disturbance Timers ---
  let lawnDisturbCooldown = 0;
  let hornDisturbCooldown = 0;
  let wasHonking = false;

  // --- Resize Handling ---
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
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

    projectileToastCooldown = Math.max(0, projectileToastCooldown - dt);
    dropOffCooldown = Math.max(0, dropOffCooldown - dt);

    // Gentle natural menace decay when not actively wreaking havoc
    if (menace > 0 && !trafficManager.isPoliceActive()) {
      menace = Math.max(0, menace - 0.55 * dt);
    }

    // Update Chaos Combo decay
    if (comboTimer > 0) {
      comboTimer = Math.max(0, comboTimer - dt);
      if (comboTimer <= 0) {
        comboCount = 0;
      }
    }

    // Age floating 3D world popups
    for (let i = activePopups.length - 1; i >= 0; i--) {
      activePopups[i].age += dt;
      if (activePopups[i].age >= activePopups[i].maxAge) {
        activePopups.splice(i, 1);
      }
    }

    // 1. Poll input (Keyboard + Mouse + Gamepad)
    const input = truckController.pollInput();
    if (
      !audioUnlocked &&
      (Math.abs(input.throttle) > 0.1 ||
        Math.abs(input.steer) > 0.1 ||
        input.armActionPressed ||
        input.boost ||
        input.horn)
    ) {
      unlockAudio();
    }

    if (input.checklistTogglePressed) {
      hud.toggleChecklist();
    }

    if (input.timeCyclePressed) {
      const next = atmosphere.cycleMode();
      hud.showToast(
        `Sky: ${next === 'day' ? 'Sunny Day' : next === 'sunset' ? 'Golden Sunset' : 'Neon Night'}`,
        'info'
      );
    }

    // Check Tip Zone dump before handing armActionPressed to the arm
    const bodyPos = truckController.getBody().position;
    const inTipZone = layout.isInTipZone(bodyPos.x, bodyPos.z);
    const inSchoolZone = layout.isInSchoolZone(bodyPos.x, bodyPos.z);
    const inHospitalZone = layout.isInHospitalZone(bodyPos.x, bodyPos.z);
    let armInput = input;

    if (
      inTipZone &&
      input.armActionPressed &&
      shiftSummary === null &&
      (armSystem.getHopperFill() > 0 ||
        binsEmptied > 0 ||
        localsBinned > 0 ||
        propsStolen > 0 ||
        structuresSmashed > 0)
    ) {
      const dumped = armSystem.dumpHopperAtTip();
      const dumpPay = Math.round(dumped.dumpedFill * 2.5);
      officialPay += dumpPay;
      adjustMenace(-15);
      incrementObjective('dump_tip', 1);
      truckController.triggerHopperBounce(1.3);
      truckController.triggerCameraShake(0.35, 0.3);
      audio.playTipDumpFanfare();

      const dumpPos = new THREE.Vector3(layout.tipZone.center.x, 1.8, layout.tipZone.center.z);
      propsManager.spawnRubbishBurst(dumpPos, 32, 6.0);
      spawnWorldPopup(dumpPay > 0 ? `TIP DUMP! +$${dumpPay}` : 'SHIFT COMPLETE!', dumpPos, 'green');

      hud.showToast(
        dumpPay > 0 ? `TIP DUMPED! +$${dumpPay} Load Pay! (-15 Menace)` : 'SHIFT COMPLETE AT THE TIP!',
        'cash'
      );

      shiftSummary = {
        binsEmptied,
        officialPay,
        mischiefBonus,
        totalPay: officialPay + mischiefBonus,
        menaceRank: computeMenaceRank(menace),
        localsBinned,
        propsStolen,
        structuresSmashed,
      };

      armInput = { ...input, armActionPressed: false };
    }

    // 2. Step Physics World
    world.step(FIXED_TIME_STEP, dt, 3);

    // 3. Update Truck Physics, Visuals & Camera
    const truckTelemetry = truckController.update(dt, input, camera);
    const truckBody = truckController.getBody();
    truckVelTmp.set(truckBody.velocity.x, truckBody.velocity.y, truckBody.velocity.z);

    // Update Atmosphere (Day / Sunset / Night), Night Lights, Bloom & sun target grid snap
    const tx = truckTelemetry.worldPosition.x;
    const tz = truckTelemetry.worldPosition.z;
    const atmo = atmosphere.update(dt, truckTelemetry.worldPosition);
    truckController.setHeadlightIntensity(atmo.headlightFactor);
    destructiblesManager.setNightLightFactor(atmo.headlightFactor);
    postFx.setNightIntensity(atmo.headlightFactor);
    const snapX = Math.round(tx * 0.5) * 2;
    const snapZ = Math.round(tz * 0.5) * 2;
    sunLight.target.position.set(snapX, 0, snapZ);
    sunLight.position.set(snapX + atmo.sunOffset.x, atmo.sunOffset.y, snapZ + atmo.sunOffset.z);

    // 4. Rebuild combined grabbables list (base + side-job passengers + dynamic drivers/cops + snapped lamp posts)
    combinedGrabbables.length = 0;
    for (let i = 0; i < baseGrabbables.length; i++) combinedGrabbables.push(baseGrabbables[i]);
    const jobGrabbables = sideJobsManager.getGrabbables();
    for (let i = 0; i < jobGrabbables.length; i++) combinedGrabbables.push(jobGrabbables[i]);
    for (let i = 0; i < dynamicGrabbables.length; i++) combinedGrabbables.push(dynamicGrabbables[i]);
    const debrisGrabbables = destructiblesManager.getGrabbableDebris();
    for (let i = 0; i < debrisGrabbables.length; i++) combinedGrabbables.push(debrisGrabbables[i]);

    // 5. Update Hydraulic Arm, Grabber & Compactor
    const armTelemetry = armSystem.update(dt, armInput, combinedGrabbables);

    // 6. Update World Systems (BEFORE hopperContents.update so hopper visuals override body->mesh sync!)
    destructiblesManager.update(dt);
    specialsManager.update(dt, truckBody, truckTelemetry.worldPosition);
    propsManager.update(dt);
    localsManager.update(dt, truckTelemetry.worldPosition);
    sideJobsManager.update(dt, truckTelemetry.worldPosition);
    trafficManager.update(
      dt,
      truckTelemetry.worldPosition,
      truckVelTmp,
      truckTelemetry.speedKmh,
      menace
    );

    // 7. Update Physical Visible Hopper Contents (rubbish physics + riding people + climb-out animations)
    hopperContents.update(
      dt,
      truckVelTmp,
      truckTelemetry.worldQuaternion,
      armTelemetry.hopperFill,
      armTelemetry.compactedFloor
    );

    // 8. Check Stop-and-Honk Side Job Drop-Offs at School & Hospital!
    const hornJustPressed = truckTelemetry.isHonking && !wasHonking;
    if (hornJustPressed && dropOffCooldown <= 0) {
      if (inSchoolZone && hopperContents.hasRelevantPassengers('school')) {
        if (truckTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'school',
            truckTelemetry.worldPosition,
            truckTelemetry.worldQuaternion
          );
          const basePay = res.relevantCount * 85 + res.escapedCount * 35;
          const earned = registerComboAction(basePay, true);
          adjustMenace(res.incapacitatedCount > 0 ? 12 : -12);
          incrementObjective('side_jobs', 1);
          sideJobsManager.scheduleRespawn('school');
          audio.playSchoolBell();
          audio.playCashRegister();
          spawnWorldPopup(`SCHOOL RUN! +$${earned}`, truckTelemetry.worldPosition, 'gold');
          const detail =
            res.incapacitatedCount > 0
              ? `${res.escapedCount}/${res.relevantCount} climbed out (${res.incapacitatedCount} squished!)`
              : res.stuckCount > 0
                ? `${res.escapedCount}/${res.relevantCount} climbed out (${res.stuckCount} stuck!)`
                : `All ${res.escapedCount} kids hopped out safely! (-12 Menace)`;
          hud.showToast(`🏫 SCHOOL RUN COMPLETE +$${earned}! ${detail}`, 'cash');
        } else {
          hud.showToast('SLOW DOWN & STOP TO LET THE KIDS OUT!', 'info');
        }
      } else if (inHospitalZone && hopperContents.hasRelevantPassengers('hospital')) {
        if (truckTelemetry.speedKmh < 6.0) {
          dropOffCooldown = 2.5;
          const res = hopperContents.attemptDropOff(
            'hospital',
            truckTelemetry.worldPosition,
            truckTelemetry.worldQuaternion
          );
          const basePay = res.relevantCount * 115 + res.escapedCount * 35;
          const earned = registerComboAction(basePay, true);
          adjustMenace(res.incapacitatedCount > 0 ? 14 : -14);
          incrementObjective('side_jobs', 1);
          sideJobsManager.scheduleRespawn('hospital');
          audio.playTipDumpFanfare();
          spawnWorldPopup(`ER DROP-OFF! +$${earned}`, truckTelemetry.worldPosition, 'cyan');
          const detail =
            res.incapacitatedCount > 0
              ? `${res.escapedCount}/${res.relevantCount} made it out (${res.incapacitatedCount} DOA!)`
              : res.stuckCount > 0
                ? `${res.escapedCount}/${res.relevantCount} scrambled out (${res.stuckCount} still stuck in hopper!)`
                : `Patients delivered! (-14 Menace)`;
          hud.showToast(`🏥 AMBULANCE RUN COMPLETE +$${earned}! ${detail}`, 'cash');
        } else {
          hud.showToast('STOP THE TRUCK TO UNLOAD PATIENTS AT ER!', 'info');
        }
      }
    }

    // 9. Surface Detection & Calmer Lawn/Horn Triggers
    lawnDisturbCooldown = Math.max(0, lawnDisturbCooldown - dt);
    hornDisturbCooldown = Math.max(0, hornDisturbCooldown - dt);

    const lawnHouse = layout.getHouseLawnAt(tx, tz);
    truckController.setSurface(lawnHouse !== -1 ? 'lawn' : 'road');

    if (lawnHouse !== -1 && lawnDisturbCooldown <= 0 && truckTelemetry.speedKmh > 5) {
      lawnDisturbCooldown = 4.2;
      adjustMenace(1.5);
      localsManager.notifyDisturbance(lawnHouse, 'lawn_driven', truckTelemetry.worldPosition);
    }

    if (
      truckTelemetry.isHonking &&
      !inSchoolZone &&
      !inHospitalZone &&
      (!wasHonking || hornDisturbCooldown <= 0)
    ) {
      hornDisturbCooldown = 3.2;
      for (const house of layout.houses) {
        const dx = house.housePos.x - tx;
        const dz = house.housePos.z - tz;
        if (dx * dx + dz * dz < 18 * 18) {
          localsManager.notifyDisturbance(house.index, 'horn', truckTelemetry.worldPosition);
        }
      }
    }
    wasHonking = truckTelemetry.isHonking;

    // 10. Update Procedural & Directional Audio
    audio.updateEngine(truckTelemetry.rpmNormalized, truckTelemetry.speedKmh);
    audio.setReverseBeep(truckTelemetry.isReversing);
    audio.setHorn(truckTelemetry.isHonking);
    audio.setTurboBoost(truckTelemetry.isBoosting);
    audio.setHydraulicWhine(armTelemetry.isMoving ? 0.85 : armTelemetry.isCompacting ? 1.0 : 0);

    const sirenState = trafficManager.getClosestSirenState(
      truckTelemetry.worldPosition,
      truckTelemetry.rightDir
    );
    audio.updatePoliceSiren(sirenState.active, sirenState.distance, sirenState.pan);

    // 11. Exhaust smoke puffs
    updateExhaust(dt, truckTelemetry.rpmNormalized, truckTelemetry.isBoosting);

    // 12. Update HUD, Expanded Radar Minimap, 3D Speech Bubbles & 3D World Score Popups
    const truckYaw = Math.atan2(
      -truckTelemetry.forwardDir.x,
      -truckTelemetry.forwardDir.z
    );

    for (let i = 0; i < binGrabbables.length; i++) {
      const b = binGrabbables[i];
      minimapBins[i].x = b.body.position.x;
      minimapBins[i].z = b.body.position.z;
      minimapBins[i].emptied = b.isEmptied;
    }

    const hudState: GameHudState = {
      hopperFill: armTelemetry.hopperFill,
      compactedFloor: armTelemetry.compactedFloor,
      isFullyCompacted: armTelemetry.isFullyCompacted,
      hopperManifest: hopperContents.getManifest(),
      cash: officialPay + mischiefBonus,
      menace,
      speedKmh: truckTelemetry.speedKmh,
      isReversing: truckTelemetry.isReversing,
      boostLevel: truckTelemetry.boostLevel,
      isBoosting: truckTelemetry.isBoosting,
      comboCount,
      comboTimerRatio: comboCount > 0 ? comboTimer / COMBO_WINDOW_SEC : 0,
      timeOfDay: atmosphere.getMode(),
      cameraMode: truckTelemetry.cameraMode,
      armPhase: armTelemetry.phase,
      targetedLabel: armTelemetry.targetedEntity ? armTelemetry.targetedEntity.label : null,
      heldLabel: armTelemetry.heldEntity ? armTelemetry.heldEntity.label : null,
      inTipZone,
      inSchoolZone,
      inHospitalZone,
      policeActive: trafficManager.isPoliceActive(),
      policeCount: trafficManager.getPoliceCount(),
      gamepadConnected: truckController.isGamepadConnected(),
      audioMuted: audio.isMuted(),
      bloomEnabled: postFx.isEnabled(),
      objectives,
      shiftSummary,
      minimap: {
        worldHalfExtent: layout.worldHalfExtent,
        truckX: tx,
        truckZ: tz,
        truckYaw,
        tipX: layout.tipZone.center.x,
        tipZ: layout.tipZone.center.z,
        schoolX: layout.schoolZone.center.x,
        schoolZ: layout.schoolZone.center.z,
        hospitalX: layout.hospitalZone.center.x,
        hospitalZ: layout.hospitalZone.center.z,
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

    hud.update(hudState);
    hud.updateSpeechBubbles(combinedBubbles, camera);
    hud.updateWorldPopups(activePopups, camera);

    // 13. Render Scene (with Selective Bloom when enabled)
    postFx.render();
  }

  requestAnimationFrame(animate);
}

bootstrap();
