import * as THREE from 'three';
import type { TruckVisualRig } from '../types';

interface DriverBackdropRig {
  root: THREE.Group;
  torsoGroup: THREE.Group;
  headGroup: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightShoulderPivot: THREE.Group;
  rightElbowPivot: THREE.Group;
  coffeeTiltPivot: THREE.Group;
  disposables: {
    geometries: THREE.BufferGeometry[];
    materials: THREE.Material[];
  };
}

// Local space coordinates in truckRig.root:
// - Forward: -Z (cab front ~ -3.1), Rear: +Z (hopper ~ +3.2)
// - Driver side: -X (cab wall at -1.13, front-left wheel outer face at -1.37)
const DRIVER_LOCAL_POS = new THREE.Vector3(-1.62, 0, -1.85);
const DRIVER_LOCAL_YAW = -Math.PI * 0.58; // Faces outward & angled slightly toward front-left camera

// Hero low-angle camera framing in truckRig.root local space.
// Looking slightly left of the truck places the truck & leaning driver cleanly
// on the RIGHT half of the viewport so the LEFT half holds the Title Menu buttons.
const CAM_BASE_LOCAL_POS = new THREE.Vector3(-6.2, 1.52, -6.9);
const CAM_BASE_LOCAL_LOOK = new THREE.Vector3(-0.4, 1.38, -3.5);

// Sip animation timings (seconds)
const SIP_INTERVAL_MIN = 4.2;
const SIP_INTERVAL_MAX = 6.0;
const SIP_RAISE_DURATION = 0.65;
const SIP_HOLD_DURATION = 1.1;
const SIP_LOWER_DURATION = 0.7;
const SIP_TOTAL_DURATION = SIP_RAISE_DURATION + SIP_HOLD_DURATION + SIP_LOWER_DURATION;

function smoothstep01(t: number): number {
  const x = THREE.MathUtils.clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function randomRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function buildMenuDriverRig(): DriverBackdropRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  const makeMat = (
    color: number,
    opts?: {
      roughness?: number;
      metalness?: number;
      emissive?: number;
      emissiveIntensity?: number;
      transparent?: boolean;
      opacity?: number;
      depthWrite?: boolean;
    },
  ): THREE.MeshStandardMaterial => {
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: opts?.roughness ?? 0.82,
      metalness: opts?.metalness ?? 0.05,
      emissive: opts?.emissive ?? 0x000000,
      emissiveIntensity: opts?.emissiveIntensity ?? 0,
      transparent: opts?.transparent ?? false,
      opacity: opts?.opacity ?? 1,
      depthWrite: opts?.depthWrite ?? true,
      flatShading: true,
    });
    materials.push(mat);
    return mat;
  };

  // Palette matching onfoot.ts High-Vis Aussie Council Worker
  const hiVisMat = makeMat(0xd4ff00, {
    roughness: 0.65,
    metalness: 0.04,
    emissive: 0x3b4d00,
    emissiveIntensity: 0.16,
  });
  const reflectiveMat = makeMat(0xf1f5f9, {
    roughness: 0.24,
    metalness: 0.45,
    emissive: 0x64748b,
    emissiveIntensity: 0.22,
  });
  const orangeStrapMat = makeMat(0xff6b00, { roughness: 0.62 });
  const navyMat = makeMat(0x1b2a41, { roughness: 0.84 });
  const darkTrimMat = makeMat(0x141b26, { roughness: 0.85 });
  const skinMat = makeMat(0xf2c19d, { roughness: 0.76 });
  const noseMat = makeMat(0xe5989b, { roughness: 0.74 });
  const capMat = makeMat(0x0f766e, { roughness: 0.75 });
  const bootLeatherMat = makeMat(0x3b281c, { roughness: 0.85 });
  const steelCapMat = makeMat(0x94a3b8, { roughness: 0.32, metalness: 0.68 });
  const gloveMat = makeMat(0xff7a1a, { roughness: 0.78 });

  // Australian Iced Coffee carton materials (classic brown/cream carton, dark lid, white/blue straw)
  const coffeeBrownMat = makeMat(0x5c3419, { roughness: 0.58 });
  const coffeeCreamMat = makeMat(0xf6edd9, { roughness: 0.62 });
  const coffeeCaramelMat = makeMat(0xd98a2b, { roughness: 0.55 });
  const coffeeLidMat = makeMat(0x28170d, { roughness: 0.48 });
  const strawWhiteMat = makeMat(0xf8fafc, { roughness: 0.35 });
  const strawBlueMat = makeMat(0x1d4ed8, { roughness: 0.38 });

  const shadowMat = makeMat(0x0b111b, {
    roughness: 1.0,
    metalness: 0.0,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });

  const root = new THREE.Group();
  root.name = 'MenuBackdropDriver';

  // Subtle grounded contact shadow beneath the driver's boots
  const contactShadow = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(0.42, 14)), shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, 0.015, -0.02);
  root.add(contactShadow);

  // --- Articulated Legs (casually crossed ankles while leaning back!) ---
  const thighGeo = trackGeo(new THREE.BoxGeometry(0.155, 0.27, 0.165));
  const shinGeo = trackGeo(new THREE.BoxGeometry(0.145, 0.25, 0.155));
  const bootGeo = trackGeo(new THREE.BoxGeometry(0.165, 0.115, 0.25));
  const steelToeGeo = trackGeo(new THREE.BoxGeometry(0.16, 0.085, 0.085));
  const soleGeo = trackGeo(new THREE.BoxGeometry(0.172, 0.03, 0.265));

  // Standing support leg (+X = anatomical left leg, angled slightly back from planted boot to leaning hips)
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(0.115, 0.6, -0.11);
  leftLegPivot.rotation.set(-0.18, 0.1, 0.03);

  const leftThigh = new THREE.Mesh(thighGeo, navyMat);
  leftThigh.position.y = -0.13;
  leftThigh.castShadow = true;

  const leftShin = new THREE.Mesh(shinGeo, navyMat);
  leftShin.position.set(0, -0.37, 0.02);
  leftShin.castShadow = true;

  const leftBootGroup = new THREE.Group();
  leftBootGroup.position.set(0, -0.58, 0.02);
  leftBootGroup.rotation.x = 0.18; // Counter-rotate so boot sole sits flat on road y = 0

  const leftBoot = new THREE.Mesh(bootGeo, bootLeatherMat);
  leftBoot.position.set(0, 0.06, 0.035);
  leftBoot.castShadow = true;

  const leftSteelToe = new THREE.Mesh(steelToeGeo, steelCapMat);
  leftSteelToe.position.set(0, 0.045, 0.14);
  leftSteelToe.castShadow = true;

  const leftSole = new THREE.Mesh(soleGeo, darkTrimMat);
  leftSole.position.set(0, 0.015, 0.04);

  leftBootGroup.add(leftBoot, leftSteelToe, leftSole);
  leftLegPivot.add(leftThigh, leftShin, leftBootGroup);
  root.add(leftLegPivot);

  // Casually crossed outer leg (-X = anatomical right leg, crossed across in front of left ankle)
  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(-0.115, 0.6, -0.1);
  rightLegPivot.rotation.set(-0.34, -0.14, 0.27);

  const rightThigh = new THREE.Mesh(thighGeo, navyMat);
  rightThigh.position.y = -0.13;
  rightThigh.castShadow = true;

  const rightKneePivot = new THREE.Group();
  rightKneePivot.position.set(0, -0.26, 0.02);
  rightKneePivot.rotation.set(0.16, 0.08, 0.15);

  const rightShin = new THREE.Mesh(shinGeo, navyMat);
  rightShin.position.y = -0.125;
  rightShin.castShadow = true;

  const rightBootGroup = new THREE.Group();
  rightBootGroup.position.set(0, -0.32, 0.02);
  rightBootGroup.rotation.set(0.24, -0.18, -0.32); // Toe casually resting near ground

  const rightBoot = new THREE.Mesh(bootGeo, bootLeatherMat);
  rightBoot.position.set(0, 0.06, 0.035);
  rightBoot.castShadow = true;

  const rightSteelToe = new THREE.Mesh(steelToeGeo, steelCapMat);
  rightSteelToe.position.set(0, 0.045, 0.14);
  rightSteelToe.castShadow = true;

  const rightSole = new THREE.Mesh(soleGeo, darkTrimMat);
  rightSole.position.set(0, 0.015, 0.04);

  rightBootGroup.add(rightBoot, rightSteelToe, rightSole);
  rightKneePivot.add(rightShin, rightBootGroup);
  rightLegPivot.add(rightThigh, rightKneePivot);
  root.add(rightLegPivot);

  // --- Upper Body / Torso Group (casually leaning back against the cab side) ---
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, 0.59, -0.11);
  torsoGroup.rotation.set(-0.23, 0.04, -0.05);
  root.add(torsoGroup);

  // Navy work belt & steel buckle
  const belt = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.235, 0.235, 0.085, 8)),
    darkTrimMat,
  );
  belt.position.y = 0.05;
  belt.castShadow = true;

  const buckle = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.085, 0.065, 0.04)), steelCapMat);
  buckle.position.set(0, 0.05, 0.235);

  // Neon Yellow-Lime High-Vis Safety Vest
  const vest = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.26, 0.232, 0.54, 8)),
    hiVisMat,
  );
  vest.position.y = 0.34;
  vest.castShadow = true;

  // Front vest zip
  const zip = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.036, 0.52, 0.03)), darkTrimMat);
  zip.position.set(0, 0.34, 0.242);

  // Twin Silver Reflective Horizontal Stripes
  const stripeLow = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.254, 0.248, 0.064, 8)),
    reflectiveMat,
  );
  stripeLow.position.y = 0.21;

  const stripeHigh = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.264, 0.258, 0.064, 8)),
    reflectiveMat,
  );
  stripeHigh.position.y = 0.39;

  torsoGroup.add(belt, buckle, vest, zip, stripeLow, stripeHigh);

  // Orange Safety Shoulder Straps
  const verticalStrapGeo = trackGeo(new THREE.BoxGeometry(0.072, 0.25, 0.035));
  const topStrapGeo = trackGeo(new THREE.BoxGeometry(0.078, 0.038, 0.38));
  for (const sx of [-0.13, 0.13]) {
    const frontStrap = new THREE.Mesh(verticalStrapGeo, orangeStrapMat);
    frontStrap.position.set(sx, 0.48, 0.195);
    frontStrap.rotation.x = -0.14;

    const backStrap = new THREE.Mesh(verticalStrapGeo, orangeStrapMat);
    backStrap.position.set(sx, 0.48, -0.195);
    backStrap.rotation.x = 0.14;

    const topStrap = new THREE.Mesh(topStrapGeo, orangeStrapMat);
    topStrap.position.set(sx, 0.615, 0);

    torsoGroup.add(frontStrap, backStrap, topStrap);
  }

  // --- Head & Friendly Council Cap ---
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.81, 0.02);

  const neck = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.085, 0.105, 0.12, 7)),
    skinMat,
  );
  neck.position.y = -0.15;

  const head = new THREE.Mesh(trackGeo(new THREE.IcosahedronGeometry(0.215, 1)), skinMat);
  head.castShadow = true;

  const nose = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.065, 0.075, 0.08)), noseMat);
  nose.position.set(0, -0.01, 0.212);

  headGroup.add(neck, head, nose);

  const eyeGeo = trackGeo(new THREE.BoxGeometry(0.04, 0.042, 0.03));
  const browGeo = trackGeo(new THREE.BoxGeometry(0.085, 0.024, 0.035));
  for (const ex of [-0.072, 0.072]) {
    const eye = new THREE.Mesh(eyeGeo, darkTrimMat);
    eye.position.set(ex, 0.04, 0.198);

    const brow = new THREE.Mesh(browGeo, bootLeatherMat);
    brow.position.set(ex, 0.092, 0.202);
    brow.rotation.z = ex < 0 ? 0.1 : -0.1;

    headGroup.add(eye, brow);
  }

  // Relaxed cheerful grin
  const smileCenter = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.095, 0.022, 0.028)),
    darkTrimMat,
  );
  smileCenter.position.set(0, -0.08, 0.198);
  headGroup.add(smileCenter);

  const smileCornerGeo = trackGeo(new THREE.BoxGeometry(0.026, 0.022, 0.028));
  for (const sx of [-0.056, 0.056]) {
    const corner = new THREE.Mesh(smileCornerGeo, darkTrimMat);
    corner.position.set(sx, -0.068, 0.192);
    headGroup.add(corner);
  }

  // Council Cap
  const capCrown = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.205, 0.224, 0.145, 8)),
    capMat,
  );
  capCrown.position.y = 0.165;
  capCrown.castShadow = true;

  const capPeak = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.26, 0.032, 0.22)), capMat);
  capPeak.position.set(0, 0.125, 0.198);
  capPeak.rotation.x = 0.06;
  capPeak.castShadow = true;

  const capBadge = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.072, 0.052, 0.026)), hiVisMat);
  capBadge.position.set(0, 0.178, 0.218);

  headGroup.add(capCrown, capPeak, capBadge);
  torsoGroup.add(headGroup);

  // --- Shared Arm Geometries ---
  const sleeveGeo = trackGeo(new THREE.BoxGeometry(0.135, 0.23, 0.135));
  const forearmGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.21, 0.11));
  const handGeo = trackGeo(new THREE.BoxGeometry(0.115, 0.115, 0.115));

  // --- Propped Left Arm (+X local, leaning back casually against the cab side) ---
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(0.325, 0.54, 0);
  leftArmPivot.rotation.set(0.52, -0.18, 0.28);

  const leftSleeve = new THREE.Mesh(sleeveGeo, navyMat);
  leftSleeve.position.y = -0.11;
  leftSleeve.castShadow = true;

  const leftElbowPivot = new THREE.Group();
  leftElbowPivot.position.set(0, -0.22, 0);
  leftElbowPivot.rotation.set(-0.82, 0.12, -0.38);

  const leftForearm = new THREE.Mesh(forearmGeo, skinMat);
  leftForearm.position.y = -0.1;
  leftForearm.castShadow = true;

  const leftGlove = new THREE.Mesh(handGeo, gloveMat);
  leftGlove.position.y = -0.23;
  leftGlove.castShadow = true;

  leftElbowPivot.add(leftForearm, leftGlove);
  leftArmPivot.add(leftSleeve, leftElbowPivot);
  torsoGroup.add(leftArmPivot);

  // --- Articulated Right Arm (-X local, front/camera-facing, holding Australian Iced Coffee!) ---
  const rightShoulderPivot = new THREE.Group();
  rightShoulderPivot.position.set(-0.325, 0.54, 0);

  const rightSleeve = new THREE.Mesh(sleeveGeo, navyMat);
  rightSleeve.position.y = -0.11;
  rightSleeve.castShadow = true;

  const rightElbowPivot = new THREE.Group();
  rightElbowPivot.position.set(0, -0.22, 0);

  const rightForearm = new THREE.Mesh(forearmGeo, skinMat);
  rightForearm.position.y = -0.1;
  rightForearm.castShadow = true;

  const rightGlove = new THREE.Mesh(handGeo, gloveMat);
  rightGlove.position.y = -0.23;
  rightGlove.castShadow = true;

  // --- Classic Australian Iced Coffee Carton/Cup + Lid + White/Blue Drinking Straw ---
  const coffeeTiltPivot = new THREE.Group();
  coffeeTiltPivot.position.set(0.015, -0.245, 0.045);

  // Lower rich-brown coffee carton body
  const cartonLower = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.105, 0.115, 0.105)),
    coffeeBrownMat,
  );
  cartonLower.position.y = -0.015;
  cartonLower.castShadow = true;

  // Cream upper milk band
  const cartonCream = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.108, 0.072, 0.108)),
    coffeeCreamMat,
  );
  cartonCream.position.y = 0.074;
  cartonCream.castShadow = true;

  // Warm caramel branding band around the middle
  const cartonStripe = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.111, 0.024, 0.111)),
    coffeeCaramelMat,
  );
  cartonStripe.position.y = 0.038;

  // Crisp white rim collar + dark espresso lid
  const lidCollar = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.116, 0.016, 0.116)),
    strawWhiteMat,
  );
  lidCollar.position.y = 0.114;

  const cartonLid = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.112, 0.026, 0.112)),
    coffeeLidMat,
  );
  cartonLid.position.y = 0.132;
  cartonLid.castShadow = true;

  // White & blue striped bendy drinking straw
  const strawGroup = new THREE.Group();
  strawGroup.position.set(0.018, 0.145, 0.012);
  strawGroup.rotation.set(0.14, 0, -0.1);

  const strawSegGeo = trackGeo(new THREE.CylinderGeometry(0.0085, 0.0085, 0.028, 6));
  for (let i = 0; i < 4; i++) {
    const seg = new THREE.Mesh(strawSegGeo, i % 2 === 0 ? strawWhiteMat : strawBlueMat);
    seg.position.y = 0.014 + i * 0.026;
    strawGroup.add(seg);
  }

  // Cute angled bendy straw tip pointing toward the driver's lips
  const strawTip = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.0085, 0.0085, 0.044, 6)),
    strawWhiteMat,
  );
  strawTip.position.set(0.008, 0.118, -0.014);
  strawTip.rotation.set(-0.62, 0, -0.18);
  strawGroup.add(strawTip);

  const strawTipStripe = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.009, 0.009, 0.016, 6)),
    strawBlueMat,
  );
  strawTipStripe.position.set(0.011, 0.125, -0.022);
  strawTipStripe.rotation.set(-0.62, 0, -0.18);
  strawGroup.add(strawTipStripe);

  coffeeTiltPivot.add(cartonLower, cartonCream, cartonStripe, lidCollar, cartonLid, strawGroup);
  rightElbowPivot.add(rightForearm, rightGlove, coffeeTiltPivot);
  rightShoulderPivot.add(rightSleeve, rightElbowPivot);
  torsoGroup.add(rightShoulderPivot);

  return {
    root,
    torsoGroup,
    headGroup,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot,
    rightShoulderPivot,
    rightElbowPivot,
    coffeeTiltPivot,
    disposables: {
      geometries,
      materials,
    },
  };
}

export class MenuBackdropDiorama {
  private readonly truckRig: TruckVisualRig;
  private readonly rig: DriverBackdropRig;
  private readonly driverGroup: THREE.Group;

  private active = false;
  private elapsed = 0;
  private cameraInitialized = false;

  // Iced Coffee sip animation state
  private sipCooldown = 2.4; // First sip happens promptly on Title Screen
  private sipTimer = -1; // >= 0 while actively sipping

  // Casual street glance head state
  private glanceCooldown = 1.6;
  private targetHeadYaw = -0.14;
  private targetHeadPitch = 0.02;
  private currentHeadYaw = -0.14;
  private currentHeadPitch = 0.02;

  // Smoothed camera tracking state (world space)
  private readonly currentCamPos = new THREE.Vector3();
  private readonly currentLookTarget = new THREE.Vector3();

  // Scratch vectors to avoid per-frame allocations
  private readonly tmpLocalCam = new THREE.Vector3();
  private readonly tmpLocalLook = new THREE.Vector3();
  private readonly tmpWorldCam = new THREE.Vector3();
  private readonly tmpWorldLook = new THREE.Vector3();

  constructor(_scene: THREE.Scene, truckRig: TruckVisualRig) {
    this.truckRig = truckRig;
    this.rig = buildMenuDriverRig();
    this.driverGroup = this.rig.root;

    this.driverGroup.position.copy(DRIVER_LOCAL_POS);
    this.driverGroup.rotation.set(0, DRIVER_LOCAL_YAW, 0);
    this.driverGroup.visible = false;

    // Parent directly to truckRig.root so local coordinates stay locked to the parked cab
    // across any neighborhood spawn position or yaw.
    this.truckRig.root.add(this.driverGroup);

    // Initialize resting arm/coffee pose cleanly
    this.applyDriverPose(0, 0);
  }

  public setActive(active: boolean): void {
    if (this.active === active) {
      this.driverGroup.visible = active;
      return;
    }
    this.active = active;
    this.driverGroup.visible = active;

    if (active) {
      this.cameraInitialized = false;
      this.sipTimer = -1;
      this.sipCooldown = randomRange(2.1, 3.0);
      this.glanceCooldown = randomRange(1.4, 2.8);
      this.applyDriverPose(0, 0);
    }
  }

  public isActive(): boolean {
    return this.active;
  }

  public update(dt: number, camera: THREE.PerspectiveCamera): void {
    if (!this.active) {
      return;
    }

    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsed += safeDt;

    // 1. Update Sip State Machine (every ~4.2-6.0s)
    let sipBlend = 0;
    let sipHoldProgress = 0;
    if (this.sipTimer >= 0) {
      this.sipTimer += safeDt;
      if (this.sipTimer >= SIP_TOTAL_DURATION) {
        this.sipTimer = -1;
        this.sipCooldown = randomRange(SIP_INTERVAL_MIN, SIP_INTERVAL_MAX);
        sipBlend = 0;
      } else if (this.sipTimer < SIP_RAISE_DURATION) {
        sipBlend = smoothstep01(this.sipTimer / SIP_RAISE_DURATION);
      } else if (this.sipTimer < SIP_RAISE_DURATION + SIP_HOLD_DURATION) {
        sipBlend = 1;
        sipHoldProgress = (this.sipTimer - SIP_RAISE_DURATION) / SIP_HOLD_DURATION;
      } else {
        const lowerElapsed = this.sipTimer - (SIP_RAISE_DURATION + SIP_HOLD_DURATION);
        sipBlend = 1 - smoothstep01(lowerElapsed / SIP_LOWER_DURATION);
      }
    } else {
      this.sipCooldown -= safeDt;
      if (this.sipCooldown <= 0) {
        this.sipTimer = 0;
      }
    }

    // 2. Casual Street Glance Head Behavior
    if (this.sipTimer < 0) {
      this.glanceCooldown -= safeDt;
      if (this.glanceCooldown <= 0) {
        this.glanceCooldown = randomRange(2.6, 4.6);
        const roll = Math.random();
        if (roll < 0.38) {
          // Glance warmly toward the camera
          this.targetHeadYaw = randomRange(-0.24, -0.06);
          this.targetHeadPitch = randomRange(-0.04, 0.05);
        } else if (roll < 0.72) {
          // Look down the suburban street
          this.targetHeadYaw = randomRange(-0.48, -0.22);
          this.targetHeadPitch = randomRange(-0.06, 0.04);
        } else {
          // Look back along the kerb/sidewalk
          this.targetHeadYaw = randomRange(0.14, 0.42);
          this.targetHeadPitch = randomRange(-0.04, 0.07);
        }
      }
    } else {
      // Face mostly forward while taking a sip
      this.targetHeadYaw = -0.1;
      this.targetHeadPitch = 0;
    }

    const headSmooth = 1 - Math.exp(-4.2 * safeDt);
    this.currentHeadYaw += (this.targetHeadYaw - this.currentHeadYaw) * headSmooth;
    this.currentHeadPitch += (this.targetHeadPitch - this.currentHeadPitch) * headSmooth;

    // 3. Apply Driver Breathing, Sip Arm, Coffee Tilt, and Head Pose
    this.applyDriverPose(sipBlend, sipHoldProgress);

    // 4. Warm Cinematic Hero Framing on Right Side of Viewport + Gentle Idle Sway
    this.truckRig.root.updateWorldMatrix(true, false);

    const swayX = Math.sin(this.elapsed * 0.36) * 0.16 + Math.cos(this.elapsed * 0.19) * 0.06;
    const swayY = Math.sin(this.elapsed * 0.48 + 0.8) * 0.065;
    const swayZ = Math.cos(this.elapsed * 0.31) * 0.12;

    this.tmpLocalCam.set(
      CAM_BASE_LOCAL_POS.x + swayX,
      CAM_BASE_LOCAL_POS.y + swayY,
      CAM_BASE_LOCAL_POS.z + swayZ,
    );
    this.tmpLocalLook.set(
      CAM_BASE_LOCAL_LOOK.x + swayX * 0.25,
      CAM_BASE_LOCAL_LOOK.y + swayY * 0.35,
      CAM_BASE_LOCAL_LOOK.z + swayZ * 0.2,
    );

    this.tmpWorldCam.copy(this.tmpLocalCam).applyMatrix4(this.truckRig.root.matrixWorld);
    this.tmpWorldLook.copy(this.tmpLocalLook).applyMatrix4(this.truckRig.root.matrixWorld);

    if (!this.cameraInitialized) {
      this.currentCamPos.copy(this.tmpWorldCam);
      this.currentLookTarget.copy(this.tmpWorldLook);
      this.cameraInitialized = true;
    } else {
      const camLerp = 1 - Math.exp(-5.0 * safeDt);
      this.currentCamPos.lerp(this.tmpWorldCam, camLerp);
      this.currentLookTarget.lerp(this.tmpWorldLook, camLerp);
    }

    camera.position.copy(this.currentCamPos);
    camera.lookAt(this.currentLookTarget);
  }

  private applyDriverPose(sipBlend: number, sipHoldProgress: number): void {
    const breath = Math.sin(this.elapsed * 1.85);
    const subtleSway = Math.sin(this.elapsed * 0.92);

    // Relaxed breathing & gentle weight shift while leaning on the cab
    this.rig.torsoGroup.position.y = 0.59 + breath * 0.008;
    this.rig.torsoGroup.rotation.x = -0.23 - sipBlend * 0.04 + breath * 0.012;
    this.rig.torsoGroup.rotation.z = -0.05 + subtleSway * 0.012;

    // Gentle sip micro-bob during the hold phase
    const sipMicroBob =
      sipHoldProgress > 0 && sipHoldProgress < 1
        ? Math.sin(sipHoldProgress * Math.PI * 3) * 0.025
        : 0;

    // Head: casual street glances + satisfied tilt-back while sipping!
    const headSipTilt = -0.22 * sipBlend - sipMicroBob * 0.5;
    this.rig.headGroup.rotation.set(
      0.16 + this.currentHeadPitch * (1 - sipBlend * 0.7) + headSipTilt,
      this.currentHeadYaw,
      0.03 + subtleSway * 0.018 - sipBlend * 0.06,
    );

    // Right arm holding the Australian Iced Coffee:
    // Rest pose -> relaxed at lower-chest/hip height; Sip pose -> raised smoothly to mouth!
    const idleArmBob = breath * 0.025 * (1 - sipBlend);
    const shoulderX = THREE.MathUtils.lerp(-0.26, -1.12, sipBlend) + idleArmBob;
    const shoulderY = THREE.MathUtils.lerp(0.14, 0.68, sipBlend);
    const shoulderZ = THREE.MathUtils.lerp(-0.15, 0.36, sipBlend);
    this.rig.rightShoulderPivot.rotation.set(shoulderX, shoulderY, shoulderZ);

    const elbowX = THREE.MathUtils.lerp(-1.28, -1.48, sipBlend) - sipMicroBob;
    const elbowY = THREE.MathUtils.lerp(0.06, -0.14, sipBlend);
    const elbowZ = THREE.MathUtils.lerp(0.08, 0.18, sipBlend);
    this.rig.rightElbowPivot.rotation.set(elbowX, elbowY, elbowZ);

    // Keep carton upright at hip height, then tilt straw cleanly toward his mouth while sipping
    const coffeePitch = THREE.MathUtils.lerp(1.52, 2.28, sipBlend) + sipMicroBob * 0.7;
    const coffeeYaw = THREE.MathUtils.lerp(-0.15, -0.28, sipBlend);
    const coffeeRoll = THREE.MathUtils.lerp(0.08, -0.16, sipBlend);
    this.rig.coffeeTiltPivot.rotation.set(coffeePitch, coffeeYaw, coffeeRoll);
  }

  public dispose(): void {
    this.active = false;
    this.driverGroup.visible = false;
    if (this.driverGroup.parent) {
      this.driverGroup.parent.remove(this.driverGroup);
    }
    for (const geo of this.rig.disposables.geometries) {
      geo.dispose();
    }
    for (const mat of this.rig.disposables.materials) {
      mat.dispose();
    }
    this.rig.disposables.geometries.length = 0;
    this.rig.disposables.materials.length = 0;
  }
}
