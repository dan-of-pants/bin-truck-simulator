# DESIGN.md — Bin Truck Simulator (3D Mischief Edition)

## 1. Concept & Tone
A silly, chaotic 3D low-poly suburban bin truck simulator inspired by *Untitled Goose Game*, *Goat Simulator*, and *Crazy Taxi*. The player drives a side-loader rubbish truck through lively multi-block neighbourhoods, collecting wheelie bins before nightfall—while moonlighting as an unofficial school bus or ambulance, dodging (or binning) police cruisers, upgrading into a Doc-Ock tentacled / bipedal transforming mech, hopping out on foot for a Servo pie and iced coffee, or breaking out of the local jail cell.

## 2. Tech Stack & Architecture (100% Code-First, Zero External Assets)
- **Framework:** Vite + TypeScript + Three.js (`ES2022`, strict mode)
- **Physics:** `cannon-es` rigid-body simulation with dedicated collision filter groups (`GROUND`, `TRUCK`, `PROP`, `LOCAL`, `RUBBISH`, `STATIC`, `GRABBED`, `VEHICLE`, `DEBRIS`) and zero-friction ground contact materials for vehicles and walking agents
- **Rendering & Performance:**
  - Procedural repeating `CanvasTexture` surfaces (asphalt grain & wear tracks, mowed-stripe grass, concrete footpaths, animated pond/ocean water ripples, radial contact shadows)
  - Custom 3-band **Gradient Sky Dome** shader + one-time procedural `PMREMGenerator` environment reflections (`scene.environment`)
  - Half-resolution selective **`UnrealBloomPass`** (`EffectComposer` + `OutputPass`, toggleable live in HUD)
  - Vertex-color static geometry batching (`mergeStaticChildren`), scene-wide material deduplication (`deduplicateSceneMaterials`), and `InstancedMesh` pools for foliage, tire skid/lawn ruts, rubbish particles, car wheels, contact shadows, water droplets, smoke puffs, and bin beacons
- **Audio:** 100% Web Audio API procedural synthesizer with stereo panning & distance attenuation (zero external audio files)
- **Persistence:** `localStorage` (`bts_save_v1`) saving banked cash, shift count, upgrades, unlocked/selected neighbourhoods, and jail state
- **Controls:** Full Keyboard + Mouse orbit/zoom + HTML5 Gamepad API (including modal/garage controller navigation)

---

## 3. Core Gameplay Loop, Shift Clock & Economy

### Shift Clock & Day/Sunset/Night Cycle
- Shifts run on a continuous **Day → Golden Sunset → Neon Night** clock (`07:00 AM` → `05:30 PM` Sunset → `08:00 PM` Nightfall, ~4.5 real minutes of daylight/sunset; `[T]` jumps time-of-day manually).
- At Sunset/Night, intact house windows glow warm amber, translucent streetlamp light cones illuminate the avenues, truck `SpotLight` headlights switch on automatically, and stars + a crescent moon appear overhead.
- **Tip Zone Closes at Night (`≥ 08:00 PM`):** The truck can still return to the Tip to dump whatever was collected in the hopper, but cannot start another collection run—the shift must end after that drop-off.

### Economy & Tip Zone Flow
- **No Cash for Mischief or Damage:** Smashing houses, yeeting props, detonating BBQs, ramming cars, or binning locals builds **Menace** and the **Chaos Combo (`×2`–`×20`)**, never money.
- **Money is Earned Only From:**
  1. **End-of-Shift Pay** (paid when ending a shift at the Tip Zone):
     - `$28` per collected town bin + `$180` **100% Town Completion Bonus** if every bin is collected.
     - Ending early (before all bins are collected) applies a `0.72×` reduced payout; `0` bins collected pays `$0`.
     - Getting arrested ends the shift immediately at `50%` of the early payout.
  2. **Side Jobs** (School Bus & Ambulance drop-offs pay cash immediately into banked funds).
- **Multi-Visit Tip Zone Summary:** Emptying the hopper at the Tip displays `Bins Collected: X / Y` and projected vs. full shift pay:
  - While bins remain (and before nightfall): default prompt is **Continue Shift**, with **End Shift Early** as secondary.
  - Once all bins are collected: default prompt flips to **End Shift & Collect Full Pay!**, with **Keep Cruising** as secondary.
  - At nightfall: **Continue Shift** is locked out; player must **End Shift**.

### Between-Shifts Garage, Upgrades & Persistence
Ending a shift opens the **Council Depot Garage** (full controller D-Pad/stick + `A`/`B` navigation) where players can **Save Progress**, **Reset Save**, **Choose Neighbourhood** (once unlocked), and buy **7 Upgrades**:

| Upgrade | Tiers & Costs | Effect |
|---|---|---|
| **Hopper Capacity** | Lv 1–3 (`$120 / $260 / $480`) | `1.35×` → `1.75×` → `2.25×` haul capacity per Tip visit |
| **Hydraulic Grabber Arm** | Lv 1–3 (`$150 / $340 / $650`) | Lv 1 Extended Reach → Lv 2 Heavy-Duty (**lift & yeet entire cars!**) → Lv 3 **Doc-Ock Tentacle Arm** (6-segment metallic Bezier tentacle with 4-prong glowing claw that can **hoist cars & rip/fling whole houses!**) |
| **Turbo Overdrive** | Lv 1–2 (`$140 / $300`) | Larger Nitro tank, faster recharge, higher boost top speed (`26.5 → 30 → 34 m/s`) |
| **Bipedal Bin-Mech `[M]`** | Lv 1 (`$550`) | Transform truck into a 5.8m stomping Transformers-style Bin-Mech with car-launching haymaker punches & smooth enter/exit transform animations (hopper contents visibly slosh onto the road on transform!) |
| **Mech Jetpack** | Lv 1 (`$450`) | Twin back thrusters for Bipedal Bin-Mech; hold `[F]` / `[LB]` to fly & hover over houses/police with seismic landing stomps |
| **Radio Truck Sky-Drop** | Lv 1 (`$380`) | While on foot, press `[R]` / `[B]` to drop your 4.2-ton Bin Truck out of the sky onto a glowing orbital target, crushing & blasting anything underneath |
| **Hi-Vis Kevlar Vest** | Lv 1–2 (`$90 / $200`) | Boosts on-foot Max HP (`100 → 150 → 200`) |

---

## 4. Truck, Hydraulic Arm, Physical Hopper & Mech Mechanics

### Driving, Turbo & Camera
- Weighty, bouncy arcade-sim driving with 2nd-order suspension roll/pitch/bounce, reverse gear, air horn (`H` / `RB`), rechargeable **Turbo Nitro Boost** (`F` / `LB`) with twin exhaust flames & FOV warp, impact camera shake, and rear-wheel tire skid marks on asphalt / muddy ruts & grass clods on lawns.
- **Camera:** Smooth damped third-person chase cam, toggleable kerbside **Arm Cam** (`C` / `Y`), full **Mouse Drag 360° Orbit + Scroll Zoom**, Gamepad **Right-Stick Orbit**, and **`V` / `R3`** recenter (with gentle auto-recenter when driving forward).

### Universal Hydraulic Grabber Arm & Compactor
- Kerbside (`+X`) ground reticle locks onto the nearest valid grabbable (wheelie bins, mischief props, BBQs, Bin Chickens, ducks, locals, kids, patients, cyclists, police officers, snapped lamp posts—plus cars at Lv 2 and whole houses at Lv 3 Doc-Ock!).
- **Uncollected Bin Markers:** Every unemptied wheelie bin displays a pulsing glowing ground ring and bobbing golden overhead beacon (hidden immediately once collected).
- `Space` / `E` (`A`): Extend → Clamp → Lift → Shake/Dump (bins tip upside-down and return upright; non-bins drop into the hopper; heavy cars/houses are flung overhead).
- `Q` (`X`): Early release / **Yeet** mid-swing.
- `R` (`B`): **Hopper Compactor** — squishes loose rubbish down to a permanent **compacted floor (`compactedFloor`)** (~48% of dumped volume, shown as a striped solid layer on the HUD gauge) so players cannot compact to `0%` and must eventually visit the Tip.

### Physical & Visible Hopper Contents (`src/truck/hopper.ts`)
- **Sloshing Rubbish:** Dumped bin contents spawn physical low-poly rubbish pieces inside the open rear hopper that slide, jostle, and bounce against the walls with truck acceleration and cornering.
- **Visible Protesting Riders:** Hoppered people (locals, cops, kids, patients, cyclists) ride visibly inside the hopper with live 3D-projected speech bubbles, complaining loudly if the hopper contains rubbish or when fresh trash is dumped on them.
- **Compactor Hazards & Distinct Compacted Materials:** Running the compactor with people inside triggers panicked protests and rolls injury (`55%` healthy → injured) and incapacitation (`30%` healthy / `50%` injured → flattened & silent). The compacted slab dynamically changes visual appearance for **rubbish**, **people** (clothing patchwork, crimson streaks, protruding sneakers/hats), or **mixed** loads.
- **Auto-Escape for Non-Job Riders:** Non-job people (`local`, `police_officer`) automatically attempt to climb over the tailgate and flee whenever the truck stops for `≥ 1s` (healthy ~88% succeed; injured ~40% succeed / ~60% slip back groaning; incapacitated cannot move).
- **Mech Slosh-Out:** Transforming into the Bipedal Bin-Mech visibly spills all hopper rubbish and riders out onto the road.

---

## 5. Side Jobs (School Bus & Ambulance Moonlighting)
- **School Children (`school_child`):** Shorter uniform/backpack kids waving at yellow kerbside Bus Stops with golden overhead beacons. Scoop them into the hopper, pull into **Sunnyvale Primary School** (`SCH` yellow bay), stop, and **honk (`H` / `RB`)** to ring the school bell and let them climb out.
- **Injured / Ill Patients (`patient`):** Bandaged/arm-cast and pale-green queasy residents with pulsing red medical cross (`+`) halos overhead. Load them into the hopper, rush to **Suburb General Hospital** (`+` red/white ER bay), stop, and **honk** to unload.
- **Climb-Out Outcomes:** Healthy passengers climb out cleanly (~90%); injured passengers struggle and often slip back in (~45%); incapacitated passengers stay motionless. Giving them a chance to climb out completes the job and pays cash immediately (clean runs also lower Menace; delivering squished passengers spikes Menace). Fresh batches respawn automatically after ~10s.

---

## 6. On-Foot High-Vis Driver, Stealth, Servo Healing & Jailbreak

### On-Foot Gameplay (`src/player/onfoot.ts`)
- Press **`G`** (Controller `D-Pad Up`) to exit or re-enter the bin truck as a stylized low-poly council worker wearing a **neon high-vis safety vest** with reflective stripes.
- Capabilities: camera-relative walking, dust-kicking **Sprint** (`Shift` / `LB`), coyote-time **Jump** (`Space` / `A`), **Crouch / Hide** (`C` / `Ctrl`), **Punch / Shove** (`F` / Left-Click / `X`) to knock back locals/cops/bins and smash jail walls/vents, and **Radio Truck Sky-Drop** (`R` / `B` when upgraded).
- **Vulnerability & Stealth:** Furious locals and police officers throw projectiles and melee-attack the on-foot driver. Ducking behind houses, into park foliage, or crouching off main roads triggers **`🌿 HIDDEN`**, shrinking enemy sight range to `8m` and draining anger/heat 3× faster.
- **Suburb Servo Healing:** Visit the **Suburb Servo** (`☕` icon in SW Plaza) and spend **`$15`** (`E` / `Space` / `A`) on an Aussie **Pie & Iced Coffee** (`+60 HP`). Reaching `0 HP` hospitalizes the player outside Suburb General (`-$50` bill).

### Police Pursuit, Arrest & Jailbreak (`src/world/traffic.ts`, `src/world/jail.ts`)
- **Menace & Calmer Attribution:** Only player-caused actions increase Menace (AI/police collateral collisions do not). Emptying bins (`-6`), Tip dumps (`-15`), and clean side jobs (`-12`/`-14`) lower Menace alongside gentle natural decay.
- **Smart Police Cruisers (`Menace ≥ 65` / backup `≥ 85`):** Use 3-whisker obstacle avoidance to route around houses/buildings rather than smashing through them. Cruisers have `3 HP` (2 hard rams shatter the siren with sparks & dying-siren SFX; 3rd hit disables the cruiser).
- **Ending a Pursuit:** Outrun all active cruisers (`> 52m` for `10s`) so they give up, disable all cruisers, or **bin all deployed officers** (marking their cruisers driverless & ending pursuit immediately).
- **Driver Pull-Out Arrest & Jail Cell Escape:** If police pin the bin truck (`< 7 km/h` within `8.5m` for `3.5s`), an arrest progress bar fills and officers pull the driver out—ending the shift early and starting the **next shift locked inside the Police Station Jail Cell** with the Bin Truck parked right outside the entrance. Three obvious escape routes await inside the cell:
  1. **Snatch the Guard's Keys** dangling outside the iron bars (`[E]`/`[Space]`).
  2. **Pop the Loose Glowing Air Vent** on the back wall (`[E]`/`Punch`).
  3. **Smash the Cracked Brick Wall** (`3` punches `[F]`/`[X]`).

---

## 7. Neighbourhoods, World Life & Destructibles

### Two Playable Neighbourhoods (`src/world/suburb.ts`, `src/world/cyclists.ts`)
1. **Sunnyvale Suburbs (`sunnyvale`, starter):** 12-intersection suburban grid (`worldHalfExtent = 172`) with 22 destructible houses, NW Sunny Park & Duck Pond, SW Corner Shops Plaza (Bin Mart, Sunny Cafe, **Suburb Servo**, basketball/skate court), North Civic District (**Sunnyvale Primary School** & **Suburb General Hospital**), **Suburb Police Station**, and SE **Tip & Recycling Depot**.
2. **Bayside Heights (`bayside`, unlocked by clearing 100% of bins in a shift):** Visually distinct coastal neighbourhood with a turquoise oceanfront, golden sandy beach, boardwalk with palm trees & umbrellas, pastel coastal homes, **narrow single-lane side roads (`7.2m`)**, **7 parked cars directly blocking wheelie bins**, and **2 peloton packs of 10 grabbable Lycra Cyclists** cruising the avenues.

### Living World Systems
- **Destructibles & House Interiors (`src/world/destructibles.ts`):** Shatterable picket fences, snapping streetlamps (with sparks & grabbable poles), fellable trees (leaving stumps + leaf bursts), and 3-hit collapsible houses that **reveal low-poly furnished living-room interiors** (hardwood floor, rug, sofa, coffee table, glowing TV, dining set, lamp) and spawn startled indoor occupants!
- **Lively Locals (`src/world/locals.ts`):** Zero-friction walking physics with true position-delta leg animation (no walking in place). Home locals cycle through standing still, watering gardens with a watering can, checking mail, grilling at the BBQ, and yard strolls, joined by **sidewalk walkers, park strollers, and corner-shop patrons**. When provoked, angry locals stomp over, shout speech bubbles, and hurl rocks, bricks, slippers, and rubbish bags.
- **Dynamic Traffic (`src/world/traffic.ts`):** 10 AI traffic vehicles cruising the road graph + knockable parked cars (alarms, hazard blinkers, hood smoke); ramming traffic cars hard ejects furious drivers onto the street.
- **Real Pond Water & Chaos Toys (`src/world/specials.ts`):**
  - **Real Duck Pond:** Hydrodynamic drag, wheel splash plumes, and real buoyancy for bins, props, locals, and the on-foot player, inhabited by **4 fleeing, quacking, grabbable Pond Ducks**.
  - **8 Pressurized Fire Hydrants:** Snap off into 18s launching water geysers.
  - **4 Backyard Trampolines:** Launch the truck, props, and locals skyward with *BOING!* bounce.
  - **6 Grabbable Explosive Gas BBQs:** Cartoon *KABOOM!* fireball & 13m radial shockwave (with chain reactions).
  - **8 Grabbable Bin Chickens (Australian White Ibises):** Strutting, pecking, squawking, and scattering around the Tip, Park, and kerbs.

---

## 8. Procedural Web Audio (`src/audio/synth.ts`)
100% Web Audio API synthesis routed through a dynamics compressor + master mute:
- Diesel engine idle/rev chug, reversing safety beep, dual-tone truck air horn, commuter car horn, hydraulic arm whine, and turbocharger jet spool + blow-off *pssshh!*.
- **Positional Stereo Police Siren:** `StereoPannerNode` + air-absorption lowpass + inverse distance attenuation (`12m` full → `85m` silent), plus dying-siren electrical sputter when smashed.
- Bin clatter, rubbish spill cascades, grab clank, yeet whoosh, compactor crunch + comedic *boing* + maxed-out jammed groan, wood/metal/house/car crash synthesis, BBQ explosion, hydrant geyser, water splash, trampoline *boing*, angry gibberish, ibis squawk, duck quack, mech transform/stomp, school bell, Servo heal gulp, pentatonic combo chimes, and cash/tip fanfares.

---

## 9. HUD & Controls (`src/ui/hud.ts`, `src/truck/chassis.ts`)
- **HUD:** Banked Cash, Menace Meter & Rank, Worker HP & `🌿 HIDDEN` badge, live Shift Clock + Sky `[T]` pill, Mute & `✨ Bloom: ON/OFF` toggles, flashing Police Pursuit & Pull-Out Arrest bar, live Chaos Combo meter, collapsible Shift Checklist (`Tab` / `Start`), live 15 Hz **Canvas Mini-Map Radar** (roads, bins, Tip, School `SCH`, Hospital `+`, Servo `☕`, waiting kids/patients, flashing police), Hopper Manifest pill, Hopper Fill + Compacted Floor gauge, Speedometer, Turbo/Jetpack fuel bar, 3D-projected Speech Bubbles & World Score Popups, and controller-navigable Tip Dump & Garage Upgrade modals.
- **Controls (Keyboard / Mouse / Controller):**
  - **Drive / Walk:** `WASD` or Arrows / `LS` • **Handbrake / On-Foot Sprint:** `Shift` / `LT` (`LB` sprint)
  - **Grab Arm / Dump / Interact / Jump:** `Space` or `E` / `A` • **Yeet / On-Foot Punch:** `Q` (`F`/Click on foot) / `X`
  - **Compact / On-Foot Radio Sky-Drop:** `R` / `B` • **Turbo Boost / Mech Jetpack:** `F` / `LB`
  - **Horn (Drop-Off at School/Hospital):** `H` / `RB` • **Arm Cam / On-Foot Crouch:** `C` / `Y`
  - **Camera Orbit & Zoom:** Mouse Drag + Scroll / `RS` • **Recenter Cam:** `V` / `R3`
  - **Exit/Enter Truck:** `G` / `D-Pad Up` • **Mech Transform:** `M` / `D-Pad Down`
  - **Cycle Sky:** `T` • **Checklist:** `Tab` / `Start` • **Reset Truck:** `Backspace` / `Select`

---

## 10. Modular Folder Structure
- `src/main.ts` — App bootstrap, fixed-timestep loop, economy/shift flow, system wiring
- `src/types.ts` — Shared interfaces, physics collision groups, HUD & save contracts
- `src/game/progression.ts` — `localStorage` persistence, shift payout math, upgrade & neighbourhood catalogs
- `src/truck/model.ts` — Procedural truck, open hopper, compactor paddle, headlights, flames, contact shadow
- `src/truck/chassis.ts` — Arcade-sim driving physics, turbo, camera orbit/shake, tire skids, keyboard/gamepad input
- `src/truck/arm.ts` — Articulated grabber arm, Doc-Ock Lv3 Bezier tentacle, reach/strength upgrades, yeet, compactor
- `src/truck/hopper.ts` — Physical sloshing rubbish, visible riding/protesting people, compactor outcomes, climb-outs & mech spill
- `src/truck/mech.ts` — Bipedal Bin-Mech rig, enter/exit transform animations, stomping, punches, and jetpack flight
- `src/player/onfoot.ts` — On-foot High-Vis council worker, movement/sprint/jump/crouch/punch, stealth & HP
- `src/world/suburb.ts` — Sunnyvale Suburbs & Bayside Heights generators, civic campuses, Police Station, Servo, pond, instanced foliage
- `src/world/props.ts` — Wheelie bins, uncollected bin beacons, pooled instanced rubbish spills, mischief props
- `src/world/destructibles.ts` — Breakable fences, lamps, trees, 3-hit collapsible houses with interiors & night lights
- `src/world/locals.ts` — Zero-friction yard routines, sidewalk/park/shop pedestrians, projectile throwing, on-foot combat
- `src/world/traffic.ts` — Dynamic parked cars, AI road traffic, driver ejections, smart avoiding Police Cruisers & arrest mechanic
- `src/world/jobs.ts` — School Bus children & Ambulance patients with overhead cues & respawning runs
- `src/world/specials.ts` — Real pond water physics, fleeing grabbable ducks, fire hydrants, trampolines, explosive BBQs, Bin Chickens
- `src/world/jail.ts` — 3-route Police Station Jailbreak controller & Radio Truck Sky-Drop shockwave controller
- `src/world/cyclists.ts` — Bayside Heights Lycra Cyclist peloton packs
- `src/world/atmosphere.ts` — Automatic Day/Sunset/Night shift clock, Gradient Sky Dome shader, PMREM IBL, sun/moon/stars
- `src/render/postfx.ts` — Half-resolution selective `UnrealBloomPass` post-processing pipeline
- `src/audio/synth.ts` — Procedural Web Audio synthesizer & directional stereo police siren
- `src/ui/hud.ts` — HUD overlay, minimap radar, speech bubbles, world popups, controller-navigable Tip & Garage modals
- `src/utils/optimize.ts` — Vertex-color static geometry batching & scene material deduplication
- `src/utils/textures.ts` — Procedural repeating `CanvasTexture` generators (asphalt, grass, footpath, water, contact shadow)
