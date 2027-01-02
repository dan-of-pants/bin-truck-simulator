import * as THREE from 'three';
import * as CANNON from 'cannon-es';

/**
 * Shared coordinate & physics conventions across all modules:
 * - Right-handed Y-up world; road surface is at y = 0.
 * - Truck local coordinates:
 *   - Forward (cab / front bumper): -Z  (front around z = -3.2)
 *   - Rear (open hopper):           +Z  (rear around z = +3.2)
 *   - Kerbside / Passenger side:    +X  (arm mounts at x = +1.18, reaches to +X)
 *   - Driver side:                  -X
 *   - Up:                           +Y
 */

export const COLLISION_GROUPS = {
  GROUND: 1,
  TRUCK: 2,
  PROP: 4,
  LOCAL: 8,
  RUBBISH: 16,
  STATIC: 32,
  GRABBED: 64,
  VEHICLE: 128,
  DEBRIS: 256,
} as const;

export type GrabbableKind =
  | 'bin_red'
  | 'bin_yellow'
  | 'bin_green'
  | 'gnome'
  | 'letterbox'
  | 'flamingo'
  | 'lawnmower'
  | 'trolley'
  | 'cone'
  | 'local'
  | 'police_officer'
  | 'school_child'
  | 'patient'
  | 'swimmer'
  | 'taxi_passenger'
  | 'sunbather'
  | 'surfboard'
  | 'snowman'
  | 'skier'
  | 'stranded_skier'
  | 'vip_skier'
  | 'ski_lift_chair'
  | 'roswell_alien'
  | 'hazmat_scientist'
  | 'conspiracy_nutter'
  | 'radioactive_barrel'
  | 'mini_ufo'
  | 'tip_worker'
  | 'cyclist'
  | 'ibis'
  | 'duck'
  | 'bbq'
  | 'vehicle'
  | 'house_chunk'
  | 'debris';

export interface GrabbableEntity {
  id: string;
  kind: GrabbableKind;
  label: string;
  body: CANNON.Body;
  mesh: THREE.Object3D;
  mass: number;
  hopperFillValue: number;
  cashValue: number;
  menaceValue: number;
  isBin: boolean;
  isEmptied: boolean;
  isTipped: boolean;
  isInHopper: boolean;
  isGrabbed: boolean;
  homeHouseIndex: number;
  /** World-space grab offset from body center (optional) */
  grabOffsetY?: number;
  onGrabStart?: () => void;
  onGrabEnd?: (wasYeeted: boolean) => void;
  /** Called when a bin is inverted and shaken over the hopper. Returns fill amount added. */
  onShakeOverHopper?: (hopperWorldPos: THREE.Vector3) => number;
  /** Called when an entity itself is dumped into the hopper (locals, props, or whole bins). */
  onHoppered?: () => void;
  /** Called when knocked over / tipped beyond threshold. */
  onTipped?: () => void;
}

export interface TruckInputState {
  throttle: number; // -1 (reverse) to +1 (forward)
  steer: number; // -1 (left) to +1 (right)
  brake: boolean;
  horn: boolean;
  armActionPressed: boolean; // Rising edge: Space / E / Gamepad A
  yeetPressed: boolean; // Rising edge: Q / Gamepad X
  compactPressed: boolean; // Rising edge: R / Gamepad B
  cameraTogglePressed: boolean; // Rising edge: C / Gamepad Y
  resetPressed: boolean; // Rising edge: Backspace / Select
  checklistTogglePressed: boolean; // Rising edge: Tab / Start
  /** Right-stick horizontal camera orbit (-1..+1) */
  camOrbitX: number;
  /** Right-stick vertical camera orbit (-1..+1) */
  camOrbitY: number;
  /** Recenter camera (R3 / V) */
  camRecenterPressed: boolean;
  /** Turbo Nitro Boost held (F / Gamepad LB) */
  boost: boolean;
  /** Toggle On-Foot / Exit-Enter Truck rising edge (G / Gamepad D-Pad Up) */
  toggleOnFootPressed: boolean;
  /** Toggle Bipedal Mech Transform rising edge (M / Gamepad D-Pad Down) */
  toggleMechPressed: boolean;
  /** Toggle Wood Chipper hopper shredder blades ON/OFF (X / Gamepad D-Pad Right) */
  toggleChipperPressed: boolean;
  /** On-foot punch / action (F / Left-click / Gamepad X) */
  punchPressed: boolean;
  /** Radio Sky-Drop truck while on foot (R / Gamepad B) */
  radioDropPressed: boolean;
  /** Dual-button Illegal Dump / Black Hole Eject combo (Shift+Q / Ctrl+Q / Gamepad LB+X) */
  dumpHopperComboPressed: boolean;
  /** On-foot right tipped bin / start-stop wheeling upright bin (V / Gamepad Y) */
  wheelBinPressed?: boolean;
  /** Truck cycle deployed Servo-Tendril beam mode: None -> Graviton Tractor -> Solar-Lance Melter (T / Gamepad D-Pad Left) */
  armBeamCyclePressed?: boolean;
  /** Truck toggle Single Arm vs All Multi-Servo Arms deployed (B) */
  armMultiTogglePressed?: boolean;
  /** Truck hold to aim deployed Servo-Tendril beam reticle (Right-Click / Z / Gamepad LT) */
  armBeamAimHeld?: boolean;
  /** Truck hold to fire deployed Servo-Tendril beam (Left-Click / E while aiming / Gamepad RT while aiming) */
  armBeamFireHeld?: boolean;
  /** Truck Quad Servo-Tendril Spider Jump (J / Alt / Gamepad RB) */
  quadJumpPressed?: boolean;
  /** Pause / Return to Main Menu rising edge (Escape / Gamepad Start) */
  pausePressed: boolean;
  /** Gamepad UI navigation rising edges for modals */
  uiNavX: number; // -1, 0, +1
  uiNavY: number; // -1, 0, +1
  uiConfirmPressed: boolean; // Gamepad A
  uiCancelPressed: boolean; // Gamepad B
}

export interface TruckVisualRig {
  root: THREE.Group;
  /** Tilts with acceleration, braking, and cornering for bouncy arcade feel */
  bodyGroup: THREE.Group;
  /** Attachment group on the +X kerbside for the hydraulic arm */
  armMount: THREE.Group;
  /** Local position inside bodyGroup where dumped contents/objects enter the hopper */
  hopperDropLocal: THREE.Vector3;
  /** Animated compactor paddle inside the rear hopper */
  compactorPaddle: THREE.Group;
  /** Visual heap of squished rubbish inside the hopper (scale.y maps to fill %) */
  hopperFillMesh: THREE.Mesh;
  /** 4 wheels in order [FL, FR, RL, RR] */
  wheelMeshes: THREE.Object3D[];
  /** Front wheel steering pivots [FL, FR] */
  frontSteerPivots: THREE.Object3D[];
  /** Rotating amber warning beacon on the cab roof */
  beaconPivot: THREE.Object3D;
  /** Reverse light meshes to glow when in reverse */
  reverseLightMats: THREE.MeshStandardMaterial[];
  /** Brake light meshes */
  brakeLightMats: THREE.MeshStandardMaterial[];
  /** Exhaust pipe tip in bodyGroup local space */
  exhaustLocal: THREE.Vector3;
  /** Twin boost flame cones attached to exhaust (optional for backwards compatibility) */
  boostFlameMeshes?: THREE.Mesh[];
  /** Headlight emissive materials + SpotLights for sunset/night driving */
  headlightMats?: THREE.MeshStandardMaterial[];
  headlightSpots?: THREE.SpotLight[];
  /** Retractable Wood Chipper attachment (shown once unlocked!) */
  woodChipperGroup?: THREE.Group;
  chipperLeftDrum?: THREE.Group;
  chipperRightDrum?: THREE.Group;
}

export interface TruckTelemetry {
  speedKmh: number;
  forwardSpeed: number; // m/s signed (+ forward, - reverse)
  rpmNormalized: number; // 0..1
  isReversing: boolean;
  isHonking: boolean;
  isBoosting: boolean;
  boostLevel: number; // 0..100
  isAirborne: boolean;
  airTimeSeconds: number;
  cameraMode: 'follow' | 'arm';
  worldPosition: THREE.Vector3;
  worldQuaternion: THREE.Quaternion;
  forwardDir: THREE.Vector3;
  rightDir: THREE.Vector3;
}

export type ArmPhase =
  | 'idle'
  | 'extending'
  | 'clamping'
  | 'lifting'
  | 'dumping'
  | 'returning';

export interface ArmTelemetry {
  phase: ArmPhase;
  isMoving: boolean;
  heldEntity: GrabbableEntity | null;
  targetedEntity: GrabbableEntity | null;
  leftHeldEntity?: GrabbableEntity | null;
  leftTargetedEntity?: GrabbableEntity | null;
  hopperFill: number; // 0..100
  /** Permanent compacted waste floor (0..100); compacting cannot reduce hopperFill below this */
  compactedFloor: number;
  /** Compacted density level (0..100+); shown once compactor upgrade is purchased; >=100 at tier 3 spawns a Black Hole */
  compactedDensity: number;
  /** True when hopperFill is basically equal to compactedFloor (no loose air left to squish) */
  isFullyCompacted: boolean;
  isCompacting: boolean;
  reticleWorldPos: THREE.Vector3;
}

export interface HousePlot {
  index: number;
  /** Position on the kerb edge where wheelie bins sit */
  kerbPos: THREE.Vector3;
  /** Direction pointing from the road into the house lot */
  lotNormal: THREE.Vector3;
  /** Direction along the street (driving direction so kerb is on +X of truck) */
  streetTangent: THREE.Vector3;
  /** Center of the front lawn */
  lawnCenter: THREE.Vector3;
  /** Half-extents of the lawn area (for detecting lawn-driving mischief) */
  lawnRadius: number;
  /** House center position */
  housePos: THREE.Vector3;
  /** Street-side driveway position */
  drivewayPos: THREE.Vector3;
  color: number;
  roofColor?: number;
  width?: number;
  depth?: number;
  height?: number;
  yaw?: number;
}

export interface TipZoneInfo {
  center: THREE.Vector3;
  radius: number;
}

export interface RoadNode {
  id: number;
  x: number;
  z: number;
  neighbors: number[];
}

export interface RoadSegment {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  width: number;
}

export interface DestructibleSpawn {
  kind: 'tree' | 'lamp' | 'fence' | 'house' | 'tower' | 'fuel_pump';
  x: number;
  z: number;
  yaw: number;
  houseIndex?: number;
  width?: number;
  depth?: number;
  height?: number;
  color?: number;
  roofColor?: number;
  treeVariant?: 'deciduous' | 'pine' | 'jacaranda' | 'palm' | 'cactus';
  towerStyle?: 'lifeguard' | 'pergola' | 'ski_hut' | 'radar_tower';
}

export interface ParkedCarSpawn {
  x: number;
  z: number;
  yaw: number;
  color: number;
}

export interface PondZoneInfo {
  center: THREE.Vector3;
  radiusX: number;
  radiusZ: number;
  waterLevel: number;
}

export type NeighborhoodId = 'sunnyvale' | 'bayside' | 'alpine' | 'area51';

export interface PoliceStationInfo {
  center: THREE.Vector3;
  cellSpawnPos: THREE.Vector3;
  truckOutsidePos: THREE.Vector3;
  truckOutsideYaw: number;
  cellBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export type TaxiDestinationId = 'hotel' | 'cafe' | 'bar' | 'gym';

export interface TaxiZoneInfo extends TipZoneInfo {
  id: TaxiDestinationId;
  label: string;
  badge: string;
}

export interface OceanInfo {
  enabled: boolean;
  shoreX: number;
  deepStartX: number;
  maxDepth: number;
  waterSurfaceY: number;
}

export interface SandTrapZone {
  x: number;
  z: number;
  radiusX: number;
  radiusZ: number;
}

export type AlpineShuttleDestId = 'summit' | 'chalet';

export interface AlpineInfo {
  enabled: boolean;
  slopeStartX: number;
  summitStartX: number;
  summitY: number;
  liftBasePos: THREE.Vector3;
  liftSummitPos: THREE.Vector3;
  iceZones: SandTrapZone[];
  snowbankZones: SandTrapZone[];
}

export interface Area51HangarInfo {
  id: string;
  label: string;
  centerX: number;
  centerZ: number;
  width: number;
  length: number;
  /** 'x' means road runs East-West through hangar; 'z' means road runs North-South */
  roadAxis: 'x' | 'z';
  ufoX: number;
  ufoZ: number;
}

export interface Area51LaserGateSpawn {
  id: string;
  x: number;
  z: number;
  /** 'x' spans along X (blocks N-S road); 'z' spans along Z (blocks E-W road) */
  spanAxis: 'x' | 'z';
  spanWidth: number;
  phaseOffset: number;
  cyclePeriod: number;
}

export type ArmBeamMode = 'none' | 'tractor' | 'laser';

export type OutfitId =
  | 'default'
  | 'hazmat'
  | 'swimwear'
  | 'cold_gear'
  | 'hivis_orange'
  | 'hivis_pink'
  | 'mib_suit'
  | 'alien_disguise'
  | 'tinfoil_hat';

export interface OutfitChangeRoomInfo {
  id: string;
  label: string;
  pos: THREE.Vector3;
}

export interface Area51AlienPlanetInfo {
  centerX: number;
  centerZ: number;
  halfExtent: number;
  stargatePos: THREE.Vector3;
  stargateYaw: number;
  /** Collectible wheelie bin spawns on the Alien Planet */
  binSpawns: Array<{ x: number; z: number; yaw: number }>;
  /** Alien resident spawn centers on the Alien Planet */
  alienSpawns: Array<{ x: number; z: number }>;
  /** Hidden UFO Tractor-Beam Blueprints pickup location on Planet Xenon-9 */
  ufoBlueprintsPos?: THREE.Vector3;
  /** Planet Xenon-9 arrival drop-off zone for smuggled Roswell Aliens */
  alienDropZone?: TipZoneInfo;
}

export interface Area51Info {
  enabled: boolean;
  hangars: Area51HangarInfo[];
  laserGates: Area51LaserGateSpawn[];
  barrelSpawns: Array<{ x: number; z: number }>;
  miniUfoSpawns: Array<{ x: number; z: number }>;
  /** Z coordinate of the fortified perimeter fence dividing Outer Town (+Z) from Classified Base (-Z) */
  securityFenceZ: number;
  /** Bounding box of the fenced Classified Secure Facility (only bins inside here are radioactive!) */
  secureZoneBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** Main security checkpoint gate center (raises automatically for the Bin Truck!) */
  checkpointPos: THREE.Vector3;
  /** Secondary security checkpoint right outside Hangar 51 (Stargate Hangar) */
  hangar51CheckpointPos?: THREE.Vector3;
  /** Paired drive-through Stargate teleportation portals (A = inside Hangar 51, B = Alien Planet!) */
  stargateA: THREE.Vector3;
  stargateB: THREE.Vector3;
  stargateAYaw: number;
  stargateBYaw: number;
  /** Destructive Helio-Vortex Garbage Incinerator weapon rig inside Hangar 23 */
  energyBeamPos: THREE.Vector3;
  /** Aimed shielded target inside Hangar 23 */
  energyBeamTargetPos?: THREE.Vector3;
  /** Anti-gravity levitation research bay */
  antiGravPadPos: THREE.Vector3;
  /** Collectible wheelie bin floating inside the Anti-Gravity field */
  antiGravBinSpawn?: { x: number; z: number };
  /** Experimental Black Hole Generator & stealable Singularity Blueprints */
  blackHoleGenPos: THREE.Vector3;
  /** Parked Flyable UFO spawn location */
  flyableUfoSpawn: THREE.Vector3;
  /** Discreet drop-off zone inside base for smuggled Conspiracy Nutters ($220) */
  smuggleDropZone: TipZoneInfo;
  /** Security turn-in zone for snitching on Conspiracy Nutters ($120, -25 Menace) */
  securityDropZone: TipZoneInfo;
  /** Dedicated radioactive kerbside wheelie bins placed inside the Secure Facility */
  facilityBinSpawns?: Array<{ x: number; z: number; yaw: number }>;
  /** Isolated Alien Planet mini-neighbourhood reachable via Hangar 51's Stargate */
  alienPlanet?: Area51AlienPlanetInfo;
  /** Top-level scene groups toggled so Earth & Planet Xenon-9 are never visible from each other */
  earthWorldGroup?: THREE.Group;
  alienPlanetGroup?: THREE.Group;
}

export type InteriorKind =
  | 'servo'
  | 'house'
  | 'bar'
  | 'cafe'
  | 'gym'
  | 'hotel'
  | 'police_lobby'
  | 'chalet'
  | 'summit_lodge'
  | 'depot'
  | 'alien_lab';

export interface InteriorCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type OnFootActivityPose = 'sit' | 'nap' | 'treadmill' | 'lift' | 'crouch_cover' | null;

export interface BuildingDoorway {
  id: string;
  kind: InteriorKind;
  label: string;
  entryPos: THREE.Vector3;
  exitYaw: number;
  houseIndex?: number;
  seed: number;
}

export interface SuburbLayout {
  neighborhoodId: NeighborhoodId;
  neighborhoodName: string;
  hasSchool: boolean;
  hasHospital: boolean;
  houses: HousePlot[];
  tipZone: TipZoneInfo;
  /** Council Depot bay next to the Tip (start/end shift, repairs & upgrades anytime!) */
  depotZone: TipZoneInfo;
  schoolZone: TipZoneInfo;
  hospitalZone: TipZoneInfo;
  servoZone: TipZoneInfo;
  pondZone: PondZoneInfo;
  policeStation: PoliceStationInfo;
  /** Bayside lifeguard safe drop-off zone on the beach */
  lifeguardZone?: TipZoneInfo;
  /** Bayside taxi destination zones (Hotel, Cafe, Bar, Gym) */
  taxiZones?: TaxiZoneInfo[];
  /** Sloped drivable ocean info (enabled in Bayside Heights) */
  ocean?: OceanInfo;
  /** Soft beach sand traps in Bayside Heights */
  sandTraps?: SandTrapZone[];
  /** Alpine Ski Resort mountain slope, ski lift, ice & snowbank info */
  alpine?: AlpineInfo;
  /** Alpine Ski Patrol First Aid drop-off zone */
  skiPatrolZone?: TipZoneInfo;
  /** Alpine Summit Après-Ski Lodge drop-off zone (top of slopes!) */
  summitLodgeZone?: TipZoneInfo;
  /** Alpine Village Hot Choc Chalet drop-off zone */
  chaletShuttleZone?: TipZoneInfo;
  /** Area 51 Secret Military Base hangars, laser gates, UFOs & barrels info */
  area51?: Area51Info;
  /** Area 51 Secret UFO Launch Pad drop-off zone (Roswell Alien smuggling!) */
  launchPadZone?: TipZoneInfo;
  /** Area 51 Bio-Lab Containment Bunker drop-off zone (Hazmat Scientist courier!) */
  containmentZone?: TipZoneInfo;
  truckSpawnPos: THREE.Vector3;
  truckSpawnYaw: number;
  /** Total playable half-extent (world runs approx -worldHalfExtent..+worldHalfExtent) */
  worldHalfExtent: number;
  /** Road graph nodes for AI traffic & police navigation */
  roadNodes: RoadNode[];
  /** Road centerlines for minimap rendering */
  roadSegments: RoadSegment[];
  /** Spawn blueprints for destructible trees, lamps, fences, and houses */
  destructibleSpawns: DestructibleSpawn[];
  /** Spawn blueprints for dynamic knockable parked cars */
  parkedCarSpawns: ParkedCarSpawn[];
  /** Enterable building front doorways for the on-foot Pocket Interiors system */
  doorways?: BuildingDoorway[];
  /** Contextual outdoor Outfit Change Rooms / Locker Stations */
  changeRooms?: OutfitChangeRoomInfo[];
  /** Checks whether a world XZ point is driving onto someone's lawn; returns houseIndex or -1 */
  getHouseLawnAt(x: number, z: number): number;
  /** Checks whether a world XZ point is inside the Tip / Dump Zone */
  isInTipZone(x: number, z: number): boolean;
  /** Checks whether a world XZ point is inside the School Drop-Off Zone */
  isInSchoolZone(x: number, z: number): boolean;
  /** Checks whether a world XZ point is inside the Hospital ER Drop-Off Zone */
  isInHospitalZone(x: number, z: number): boolean;
  /** Checks whether a world XZ point is inside the Suburb Servo Pie & Iced Coffee Zone */
  isInServoZone(x: number, z: number): boolean;
  /** Checks whether a world XZ point is inside the NW Park Duck Pond water */
  isInPond(x: number, z: number): boolean;
  /** Returns water surface height & depth (>0 means inside pond or ocean water) */
  getWaterDepthAt?(x: number, z: number): { inWater: boolean; depth: number; surfaceY: number; floorY: number; isOcean: boolean };
  /** Checks if XZ is inside a Bayside soft sand trap */
  isInSandTrap?(x: number, z: number): boolean;
  /** Returns ground elevation Y at world XZ (0 on flat roads, up to +22m on Alpine ski slope/summit) */
  getTerrainHeightAt?(x: number, z: number): number;
  /** Checks if XZ is on a slippery Alpine black-ice patch or frozen rink */
  isOnIce?(x: number, z: number): boolean;
  /** Checks if XZ is inside a boggy Alpine roadside snowbank */
  isInSnowbank?(x: number, z: number): boolean;
}

export interface SpeechBubbleSource {
  id: string;
  text: string;
  worldPos: THREE.Vector3;
  mood: 'annoyed' | 'panic' | 'furious' | 'cheer' | 'police';
  ttl: number;
  maxTtl: number;
}

export interface ShiftObjective {
  id: string;
  label: string;
  current: number;
  target: number;
  completed: boolean;
  isMischief: boolean;
}

export interface MinimapState {
  worldHalfExtent: number;
  truckX: number;
  truckZ: number;
  truckYaw: number;
  tipX: number;
  tipZ: number;
  depotX?: number;
  depotZ?: number;
  policeStationX?: number;
  policeStationZ?: number;
  schoolX?: number;
  schoolZ?: number;
  hospitalX?: number;
  hospitalZ?: number;
  lifeguardX?: number;
  lifeguardZ?: number;
  oceanShoreX?: number;
  alpineSlopeX?: number;
  skiPatrolX?: number;
  skiPatrolZ?: number;
  summitLodgeX?: number;
  summitLodgeZ?: number;
  chaletShuttleX?: number;
  chaletShuttleZ?: number;
  skiLiftBaseX?: number;
  skiLiftBaseZ?: number;
  launchPadX?: number;
  launchPadZ?: number;
  containmentX?: number;
  containmentZ?: number;
  smuggleDropX?: number;
  smuggleDropZ?: number;
  securityDropX?: number;
  securityDropZ?: number;
  stargateAX?: number;
  stargateAZ?: number;
  stargateBX?: number;
  stargateBZ?: number;
  blackHoleGenX?: number;
  blackHoleGenZ?: number;
  energyLabX?: number;
  energyLabZ?: number;
  onAlienPlanet?: boolean;
  alienPlanetCenterX?: number;
  alienPlanetCenterZ?: number;
  alienPlanetHalfExtent?: number;
  ufoX?: number;
  ufoZ?: number;
  securityFenceZ?: number;
  hangars?: Array<{ x: number; z: number; w: number; d: number }>;
  taxiZones?: Array<{ x: number; z: number; badge: string; highlighted: boolean }>;
  servoX?: number;
  servoZ?: number;
  roadSegments: RoadSegment[];
  bins: Array<{ x: number; z: number; emptied: boolean }>;
  police: Array<{ x: number; z: number }>;
  blackHole?: { x: number; z: number; radius?: number } | null;
  waypoint?: { x: number; z: number } | null;
  parkedTruckX?: number;
  parkedTruckZ?: number;
  passengers?: Array<{
    x: number;
    z: number;
    kind:
      | 'school_child'
      | 'patient'
      | 'swimmer'
      | 'taxi_passenger'
      | 'stranded_skier'
      | 'vip_skier'
      | 'roswell_alien'
      | 'hazmat_scientist'
      | 'conspiracy_nutter';
  }>;
}

export type UpgradeId =
  | 'hopperCapacity'
  | 'compactorTier'
  | 'armTier'
  | 'armTractorUnlocked'
  | 'armLaserUnlocked'
  | 'turboTier'
  | 'truckArmorTier'
  | 'amphibiousUnlocked'
  | 'mechUnlocked'
  | 'mechJetpackUnlocked'
  | 'radioDropUnlocked'
  | 'vestTier'
  | 'staminaTier'
  | 'combatTier'
  | 'woodChipperUnlocked';

export interface UpgradeLevels {
  hopperCapacity: number; // 0..3
  compactorTier: number; // 0..3 (3 = Singularity Black Hole Compactor!)
  armTier: number; // 0..5 (3 = Doc-Ock tentacle, 4 = Dual Doc-Ock, 5 = Quad Servo-Tendrils!)
  armTractorUnlocked: number; // 0..1 (Graviton Tractor Beam for Primary Servo-Tendril!)
  armLaserUnlocked: number; // 0..1 (Solar-Lance Melter Beam for Primary Servo-Tendril!)
  turboTier: number; // 0..2
  truckArmorTier: number; // 0..3 (Extra truck durability against crashes!)
  amphibiousUnlocked: number; // 0..1
  mechUnlocked: number; // 0..1
  mechJetpackUnlocked: number; // 0..1
  radioDropUnlocked: number; // 0..1
  vestTier: number; // 0..2
  staminaTier: number; // 0..3 (On-foot max stamina & regen!)
  combatTier: number; // 0..3 (Punch damage, knockback & lower stamina cost!)
  woodChipperUnlocked: number; // 0..2 (Lv1 Wood Chipper, Lv2 Industrial Car-Shredder!)
}

export type GraphicsQuality = 'low' | 'high';

export interface UserSettings {
  showArmRangeCircles: boolean;
  bloodAndGore: boolean;
  graphicsQuality: GraphicsQuality;
  showFpsCounter: boolean;
}

export type VehicleHornStyle = 'compact' | 'sedan' | 'ute' | 'van' | 'police';

export interface SaveProgressData {
  version: number;
  bankCash: number;
  debt: number;
  shiftNumber: number;
  totalBinsAllTime: number;
  upgrades: UpgradeLevels;
  unlockedNeighborhoods: NeighborhoodId[];
  selectedNeighborhood: NeighborhoodId;
  startInJailNextShift: boolean;
  /** Prerequisite blueprints stolen from Area 51's Black Hole Generator (unlocks Compactor Tier 3) */
  singularityBlueprintsStolen?: boolean;
  /** Experimental Solar-Lance blueprints melted out of Hangar 23's locked safe (unlocks Solar-Lance Melter Beam) */
  energyWeaponTechStolen?: boolean;
  /** Hidden UFO Tractor-Beam blueprints found on Planet Xenon-9 (unlocks Graviton Tractor Beam) */
  ufoTractorBlueprintsStolen?: boolean;
  /** Purchased driver outfits */
  ownedOutfits?: OutfitId[];
  /** Currently equipped driver outfit */
  equippedOutfit?: OutfitId;
}

export interface TipDumpModalData {
  dumpedFill: number;
  binsCollected: number;
  totalTownBins: number;
  allBinsCollected: boolean;
  projectedShiftPay: number;
  fullShiftPay: number;
  sideJobPayThisShift: number;
  earlyPenaltyApplies: boolean;
  tipClosedForNight: boolean;
}

export interface UpgradeShopModalData {
  bankCash: number;
  debt?: number;
  shiftNumber: number;
  lastShiftEarnings: number;
  grossShiftEarnings?: number;
  debtPaid?: number;
  bankCashAppliedToDebt?: number;
  debtInterestAdded?: number;
  remainingDebt?: number;
  jailFine?: number;
  lastShiftBins: number;
  lastShiftTotalBins: number;
  upgrades: UpgradeLevels;
  unlockedNeighborhoods: NeighborhoodId[];
  selectedNeighborhood: NeighborhoodId;
  newlyUnlockedNeighborhood?: NeighborhoodId | null;
  wasArrested?: boolean;
  /** Non-zero fee deducted if truck missed 9PM curfew or was totalled */
  penaltyFee?: number;
  penaltyReason?: string | null;
  savedFlash: boolean;
}

export interface DepotModalData {
  bankCash: number;
  debt?: number;
  upgrades: UpgradeLevels;
  singularityBlueprintsStolen?: boolean;
  energyWeaponTechStolen?: boolean;
  ufoTractorBlueprintsStolen?: boolean;
  ownedOutfits?: OutfitId[];
  equippedOutfit?: OutfitId;
  truckHp: number;
  truckMaxHp: number;
  repairCost: number;
  binsCollected: number;
  totalTownBins: number;
  allBinsCollected: boolean;
  projectedShiftPay: number;
  earlyPenaltyApplies: boolean;
  tipClosedForNight: boolean;
}

export type HopperPassengerHealth = 'healthy' | 'injured' | 'incapacitated';

export interface HopperManifest {
  kids: number;
  patients: number;
  swimmers: number;
  taxiPassengers: number;
  taxiDestinations: string[];
  strandedSkiers?: number;
  vipSkiers?: number;
  vipDestinations?: string[];
  roswellAliens?: number;
  hazmatScientists?: number;
  conspiracyNutters?: number;
  locals: number;
  cops: number;
  injuredCount: number;
  incapacitatedCount: number;
}

export type TimeOfDayMode = 'day' | 'sunset' | 'night';

export interface WorldPopupSource {
  id: string;
  text: string;
  worldPos: THREE.Vector3;
  color: 'gold' | 'red' | 'cyan' | 'green';
  age: number;
  maxAge: number;
}

export interface GameHudState {
  hopperFill: number; // 0..100
  compactedFloor: number; // 0..100
  compactedDensity: number; // 0..100+
  compactorTier: number; // 0..3
  blackHoleInHopper: boolean;
  blackHoleCountdown: number; // seconds left before truck is swallowed
  isFullyCompacted: boolean;
  hopperManifest?: HopperManifest;
  cash: number;
  debt?: number;
  drunkLevel?: number; // 0..10+
  radiationLevel?: number; // 0..100
  geigerActive?: boolean;
  isVomiting?: boolean;
  indoorActivityLabel?: string | null;
  menace: number; // 0..100
  speedKmh: number;
  isReversing: boolean;
  boostLevel: number; // 0..100
  isBoosting: boolean;
  comboCount: number;
  comboTimerRatio: number; // 0..1
  timeOfDay: TimeOfDayMode;
  shiftClockLabel: string;
  tipClosedForNight: boolean;
  cameraMode: 'follow' | 'arm';
  armPhase: ArmPhase;
  targetedLabel: string | null;
  heldLabel: string | null;
  leftTargetedLabel?: string | null;
  leftHeldLabel?: string | null;
  inTipZone: boolean;
  inDepotZone: boolean;
  inSchoolZone: boolean;
  inHospitalZone: boolean;
  inLifeguardZone: boolean;
  inTaxiZoneLabel: string | null;
  inSkiPatrolZone?: boolean;
  inSummitLodgeZone?: boolean;
  inChaletShuttleZone?: boolean;
  inLaunchPadZone?: boolean;
  inContainmentZone?: boolean;
  inSmuggleDropZone?: boolean;
  inSecurityDropZone?: boolean;
  isFlyingUfo?: boolean;
  canBoardUfo?: boolean;
  ufoAltitude?: number;
  ufoCargoFill?: number; // 0..100
  ufoCargoCount?: number;
  area51Prompt?: string | null;
  singularityBlueprintsStolen?: boolean;
  energyWeaponTechStolen?: boolean;
  ufoTractorBlueprintsStolen?: boolean;
  isOnAlienPlanet?: boolean;
  armBeamMode?: ArmBeamMode;
  armMultiDeployed?: boolean;
  armBeamAiming?: boolean;
  quadClimbing?: boolean;
  wheelBinPrompt?: string | null;
  isWheelingBin?: boolean;
  changeRoomPrompt?: string | null;
  equippedOutfit?: OutfitId;
  ridingSkiLift?: boolean;
  onIce?: boolean;
  inServoZone: boolean;
  isPaused: boolean;
  showArmRangeCircles: boolean;
  bloodAndGore: boolean;
  hasTurboBoost: boolean;
  truckHp: number;
  truckMaxHp: number;
  drivingVehicleLabel: string | null;
  drivingVehicleHp?: number;
  drivingVehicleMaxHp?: number;
  canHijackVehicleLabel: string | null;
  isDrivingPoliceCar: boolean;
  policeSirenOn: boolean;
  isOnFoot: boolean;
  isSwimming: boolean;
  isSubmerged: boolean;
  amphibiousUnlocked: boolean;
  isHidden: boolean;
  inJail: boolean;
  jailPrompt: string | null;
  isInsideBuilding?: boolean;
  interiorLabel?: string | null;
  doorwayPrompt?: string | null;
  interiorPrompt?: string | null;
  interiorFadeAlpha?: number;
  playerHp: number;
  playerMaxHp: number;
  playerStamina: number;
  playerMaxStamina: number;
  canBribeWitnessCost: number | null;
  witnessCallingCount: number;
  canEnterTruck: boolean;
  isMechMode: boolean;
  mechUnlocked: boolean;
  mechJetpackUnlocked: boolean;
  mechJetpackFuel: number; // 0..100
  woodChipperUnlocked: boolean;
  woodChipperActive: boolean;
  radioDropUnlocked: boolean;
  radioDropCooldown: number; // seconds remaining
  armTier: number;
  binsCollected: number;
  totalTownBins: number;
  neighborhoodName: string;
  policeActive: boolean;
  policeCount: number;
  policeForceRemaining: number;
  policeForceTotal: number;
  policeExhausted: boolean;
  policeArrestProgress: number; // 0..1 when being pulled from truck or tackled!
  policeGrabbingCount: number;
  gamepadConnected: boolean;
  audioMuted: boolean;
  bloomEnabled: boolean;
  graphicsQuality: GraphicsQuality;
  showFpsCounter: boolean;
  fps?: number;
  objectives: ShiftObjective[];
  shiftSummary: ShiftSummaryData | null;
  tipDumpModal: TipDumpModalData | null;
  depotModal: DepotModalData | null;
  upgradeShopModal: UpgradeShopModalData | null;
  minimap?: MinimapState;
}

export interface ShiftSummaryData {
  binsEmptied: number;
  officialPay: number;
  mischiefBonus: number;
  totalPay: number;
  menaceRank: string;
  localsBinned: number;
  propsStolen: number;
  structuresSmashed: number;
}

export type CrashKind = 'wood' | 'metal' | 'house' | 'car';

export interface AudioSynth {
  init(): void;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  updateEngine(rpmNormalized: number, speedKmh: number): void;
  setReverseBeep(active: boolean): void;
  setHorn(active: boolean): void;
  setHydraulicWhine(intensity: number): void; // 0..1
  setPoliceSiren(active: boolean): void;
  updatePoliceSiren(active: boolean, distance: number, pan: number): void;
  setTurboBoost(active: boolean): void;
  playSchoolBell(): void;
  playSirenFail(): void;
  playBinClatter(intensity?: number): void;
  playRubbishSpill(): void;
  playCompactorCrunch(hasNonBinItem: boolean): void;
  playCompactorMaxed(): void;
  playYeetWhoosh(): void;
  playGrabClank(): void;
  playAngryGibberish(panic?: boolean): void;
  playProjectileHit(): void;
  playCarHorn(style?: VehicleHornStyle): void;
  setVehicleHorn(active: boolean, style: VehicleHornStyle): void;
  playGoreSquish(intensity?: number): void;
  playCrash(kind: CrashKind, intensity?: number): void;
  playExplosion(): void;
  playHydrantGeyser(): void;
  playTrampolineBoing(): void;
  playComboChime(combo: number): void;
  playIbisSquawk(): void;
  playDuckQuack(): void;
  playWaterSplash(): void;
  playMechTransform(toMech: boolean): void;
  playMechStomp(): void;
  playHealGulp(): void;
  setBlackHoleHum(intensity: number): void;
  playBlackHoleSpawn(): void;
  playBlackHoleEject(): void;
  playUnderwaterBubbles(): void;
  playTaxiBell(): void;
  playRepairWrench(): void;
  playPunchHit(): void;
  playPhoneRing(): void;
  playSkiLiftClank(): void;
  playSnowCrunch(): void;
  playLaserZap(): void;
  playAlienChatter(): void;
  playBarrelSplash(): void;
  playPlasmaShot(): void;
  playPortalWhoosh(): void;
  playBeamUp(): void;
  setUfoHum(intensity: number): void;
  setWoodChipperWhir(active: boolean, load?: number): void;
  playWoodChipperShred(kind: 'wood' | 'gore' | 'clean' | 'metal' | 'rubbish'): void;
  setMenuMusic(active: boolean): void;
  setJukeboxMusic(active: boolean): void;
  playDrinkGulp(): void;
  playVomit(): void;
  playToiletFlush(): void;
  playShowerSplash(): void;
  playCashRegister(): void;
  playTipDumpFanfare(): void;
  setGeigerRate(rateHz: number): void;
  setBeamHum(mode: ArmBeamMode, firing: boolean): void;
  playCthulhuRoar(): void;
  playMetalMelt(): void;
}
