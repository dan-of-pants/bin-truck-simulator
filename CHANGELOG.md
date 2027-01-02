# Changelog

All notable changes to **Bin Truck Simulator** are documented here.
Each version bumped in `package.json` is automatically packaged with the standalone `bin-truck-simulator-offline.html` file and published to GitHub Releases on push to `main`.

## [0.9.0] - 2027-01-02

### Sector 51 Polish & Outdoor Cthulhu Bio-Containment Hangar
- **Outdoor Hangar 09 (Cthulhu Bio-Containment)**: Replaced the awkward side-door interior lab annex on Hangar 18 with a dedicated open-front outdoor hangar housing the giant glowing emerald **Cthulhu Stasis Tank**, outdoor-matching **Hazmat Scientists**, Big Red Button klaxon, and the collectible wheelie bin inside the tank. Tapping the glass (`[E]`) wakes Cthulhu to **shatter the tank, blast straight up smashing a jagged hole through the hangar roof, and fly away into the sky**, leaving the real wheelie bin right on the floor!
- **Cleaned Up Sector 51 Roads, Props & Signage**: Removed all trampolines from Sector 51, guarded all fire hydrants against every road segment so none ever spawn in or buried under roads, eliminated overlapping road/apron Z-fighting with clean N–S vs E–W elevation layers and trimmed intersection stripes, removed the unreachable sign beside Hangar 51's Stargate, and added a bright spinning golden beacon pillar over Hangar 23's melted safe blueprints.
- **Continuous Laser Scorch Trails**: Replaced individual polka-dot scorch stamps with flat ground-aligned charred burn ribbon segments that connect continuously along the swept laser path.
- **Removed Radiation Damage & Filter; Replaced Stargate Effect**: Removed the radiation damage mechanic, radiation screen filter, and Geiger clicks; passing through the Stargate now triggers a punchy **5-second max extreme drunk effect with vomiting** that wears off cleanly.

### Quad Servo-Tendrils, Beam Weapon Controls & Outfit Cleanup
- **Conflict-Free Beam Weapon Controls**: Decoupled beam aiming & firing from driving gas/brake (`RT`/`LT`) — deploy with `[T]`/`D-Pad Left`, hold **`[RMB]` / `[Z]` / Gamepad `X`** to aim with the 3D reticle, and hold **`[LMB]` / `[E]` / Gamepad `A`** to fire!
- **Fixed On-Foot Truck Movement Bug**: Fully neutralized driving/boost/jump inputs to the arm system while on foot so sprinting or pressing triggers on foot can never move the parked Bin Truck.
- **Animated Multi-Arm Retraction (`[B]` / Gamepad `L3`)**: Added Gamepad `L3` (Left Stick Click) toggle alongside `[B]`; extra arms now smoothly telescope inward into the truck body leaving only their circular mounting plates visible.
- **Matched Quad Reach & Improved Wall Climbing**: Kept Tier 5 Quad reach equal to Dual/Single reach (covering 360° blind spots without awkward over-reach), angled the truck body nose-up (`~72°`) so wheels face the wall while climbing, and added a smooth **rooftop cresting maneuver** so you roll cleanly onto rooftops at the top of walls!
- **Disabled Wearable Outfits for Now**: Locked driver appearance cleanly to the classic Council Hi-Vis outfit and hid Depot Wardrobe & outdoor Change Rooms for stability.

## [0.8.0] - 2027-01-02

### Sector 51 Living Research Labs, Helio-Vortex & Cthulhu Containment
- **Tighter, Denser Sector 51 Base & Full Black Hole Lab Roof**: Compacted the Classified North Base by ~25%, added a complete roof deck & skylights over the Black Hole Lab, added 10+ radioactive/facility wheelie bins across every research lab, and fixed the Black Hole Generator so it actively pulls in nearby scientists, lab props, barrels, cars, and the on-foot driver!
- **Living High-Tech Labs**: Populated the Black Hole Lab, Anti-Grav Research Bay, Hangar 23, and Hangar 51 with animated working scientists, equation whiteboards, chunky floor cable snakes, telemetry consoles with solid colliders, and warning signage.
- **Anti-Gravity Research Bay**: Relocated off the main road into its own West Experimental Courtyard complete with lab equipment and a collectible wheelie bin floating inside the anti-gravity field.
- **Hangar 23 — Helio-Vortex Garbage Incinerator & Meltable Safe**: Fuelled by wheeling full rubbish bins into the Fuel Loading Bay (`1 bin = GREEN READY`, consumes & collects the bin; `2+ bins = AMBER WARNING` → triggers **Thermal Overcharge**!). Overcharge melts the locked steel safe red-hot into a molten puddle, revealing undamaged **Solar-Lance Blueprints**, and stamps persistent scorch mark trails!
- **Alien Containment Lab Overhaul (Cthulhu Rampage + Tank Bin)**: Fixed rolling interior props, enlarged the stasis tank with a tentacled **Cthulhu creature** + a collectible wheelie bin inside, and made tapping the glass shatter the tank so Cthulhu rampages after scientists while exposing the bin to wheel outside! Also made the Big Red Button trigger emergency klaxon strobes & chaos.
- **Planet Xenon-9 Isolation & Upgrades**: Relocated Planet Xenon-9 to `z = -1800` with dedicated Earth/Xenon-9 scene group toggling (0% cross-visibility from any angle), removed the Xenon-9 sign, made the Central Alien Spire solid, hid **UFO Tractor-Beam Blueprints** on Xenon-9, and overhauled the Roswell Alien side job to **smuggle Aliens past Hangar 51's new checkpoint through the Stargate home to Planet Xenon-9 ($260)**!
- **Radiation System, Geiger Counter & Stargate Radiation Sickness**: Carrying radioactive cargo, Hazmat Scientists, or stepping through the Stargate triggers realistic procedural **Geiger counter clicks**, a gritty **TV-static + toxic green-amber radiation screen filter**, vomiting, and gradual health drain unless protected by a **Hazmat Suit**.

### Major New Player, Truck & UFO Features
- **On-Foot Wheelie Bin Wheeling & Righting (`[V]` / Gamepad `Y`)**: Stand knocked-over bins upright or grab upright bins to wheel them behind you — including seamlessly carrying bins through interior/exterior doorways (like the Cthulhu Tank bin and Hangar 23 fuel bins)!
- **UFO Abduction Bay Collector & Eject (`Shift+Q` / `LB+X`)**: Items pulled into the UFO tractor beam are now collected into a finite-capacity Abduction Bay (UFO-collected bins count toward town completion!) and can be rained back down anywhere with `Shift+Q` / `LB+X`.
- **New Servo-Tendril Beam Upgrades & Quad Servo-Tendrils**:
  - **Graviton Tractor Beam (`[T]`, Cyan LEDs)** (requires Planet Xenon-9 UFO Blueprints) pulls bins, props & people straight into the hopper.
  - **Solar-Lance Melter Beam (`[T]`, Orange-Red LEDs)** (requires Hangar 23 melted safe Blueprints) melts props, ignites people/objects on fire & leaves scorch trails.
  - **Quad Servo-Tendrils (Arm Tier 5)** with **Multi-Arm Toggle (`[B]`)**, **Quad Spider Jump (`[J]` / `RB`)**, **All-Fours Spider Sprint** on Turbo, and **Vertical Wall Climbing**!
- **9 Purchasable & Swappable Driver Outfits**: Functional **Hazmat Suit** (radiation immunity), **Boardies & Flippers** (1.75× swim speed, -25 HP), **Alpine Parka & Crampons** (black-ice grip + climb Mt. Snowy ski slopes), plus 6 cosmetic outfits — swappable in the **Depot Wardrobe** tab or at contextual **Outfit Change Rooms** in all 4 neighbourhoods!
- **Pubs in Every Neighbourhood & Debt Interest**: Added enterable pubs in Sunnyvale (**The Rusty Bin Pub**), Alpine (**Alpine Snow-Bunny Tavern**), and Sector 51 (**The Little A'Le'Inn**). End-of-day leftover banked cash now auto-pays debt, and unpaid debt accrues **10% daily interest**.
- **Bug Fixes**: Fixed bed napping bounce-out and headboard head-clipping, and gave all Bayside Heights palm trees solid smashable physics colliders.

## [0.7.0] - 2027-01-02

### Sector 51 Clean-Slate Rebuild & Planet Xenon-9
- **Ground-Up Clean-Slate Sector 51 Layout (`area51Layout.ts`)**: Completely rebuilt Sector 51 from scratch with a clean, logical two-zone blueprint and zero overlapping geometry, zero lamps in roads, zero mesa/fence clipping, and zero legacy suburb bleed-through.
  - **Unfenced Outer Military Town**: Open desert military housing town with 14 neat barracks (normal non-radioactive wheelie bins), PX & Fuel Depot with 3 destructible fuel pumps, Military Brig, Council Motor Pool, Classified Disposal Pit, and an outer frontage road where Conspiracy Nutters peer through the base fence.
  - **Fenced Classified Secure Facility**: Barbed-wire `TOP SECRET • AREA 51` fence encloses **only** the North Secure Base and stops cleanly clear of the twin Checkpoint Guard Booths (zero wall/window clipping). Replaced the security turn-in placeholder cube with a detailed **MP Security Processing Bunker**, placed 4 radar watchtowers strictly in base corners, placed 4 **Radioactive Sludge Bins** exclusively inside the secure facility, and built an unmistakable **Singularity Reactor — Black Hole Lab** with glowing violet pylons, overhead signage, and floor chevrons.
- **Hangar 51 Stargate → Alien Planet Mini-Neighbourhood ("Planet Xenon-9")**:
  - Tucked the single Base Stargate cleanly inside **Hangar 51 — Wormhole Division** with a straight drive-in approach.
  - Fixed Stargate event-horizon teleportation so crossing the glowing horizon always exits cleanly **out the front** of the destination gate onto a clear avenue.
  - Warping through Hangar 51's Stargate transports you to **Planet Xenon-9** — a completely separate, drivable alien planet mini-neighbourhood with twilight cosmic sky & ringed gas giant overhead, glowing obsidian alien roads, alien dome pods & bioluminescent mushrooms, **only Roswell Grey Aliens** (zero humans), and **4 collectible wheelie bins** required to clear 100% of Sector 51!
- **Hangar 23 Experimental Energy Weapons Lab + Overcharge & Fire System**:
  - Relocated the Energy Weapon turret indoors inside **Hangar 23**, aimed cleanly at a **Reinforced Energy-Shielded Target Bunker**.
  - **Normal Test Fire (`[E]`)** shoots a steady cyan beam sparking off the hexagonal shield; **Overcharge Override (`[E]`)** makes the turret whip wildly out of control, **shattering the shielded target** and setting props, vehicles, aliens, and locals **on fire** (burning people sprint around screaming in panic until extinguished or KO'd!).
  - Added stealable **Energy Weapon Core Tech (`[E]`)** saved to progress for the upcoming Energy Beam Truck Arm upgrade.
- **Fixed Anti-Gravity Test Pad**: Added responsive hover-drift `WASD` air-steering and `[Shift]` boost jet-off so the bin truck floats playfully without ever getting stuck.
- **Flyable UFO Overhaul**:
  - Standardized on a **single UFO model** (removed extra tiny mini-UFOs and mismatched static scales).
  - Replaced the plasma zapper with a classic **Emerald-Cyan Tractor Beam-Up (`[F]`)** that lifts and carries people, aliens, barrels, bins, and cars smoothly underneath the saucer!
  - Added **smooth animated descent-to-land (`[G]`)** instead of instant ground teleport, **solid static collisions** against fences, buildings, and hangars, **strict playable zone bounds** (Earth & Planet Xenon-9), and **disabled mid-air police arrests** while flying!

## [0.6.0] - 2027-01-01

### Sector 51 Massive Expansion
- **Doubled 2-Zone Base Layout & Security Checkpoint Gate**: Expanded Sector 51 to a massive `460m × 460m` desert base split by a fortified barbed-wire perimeter wall (`z = -40`) with an automatic **Main Security Checkpoint Gate** that raises for the Bin Truck's inexplicable Omega Clearance. Military housing quarters, PX/Servo, Motor Pool, Tip, and Military Brig sit outside the fence while all 4 drive-through UFO hangars and experimental facilities sit inside the Classified North Base.
- **Flyable Alien UFO**: Walk up to the gleaming parked saucer outside Hangar 18 and press `[G]` to fly! Features full arcade saucer flight (`[WASD]` + `[Space]`/`[C]` altitude + `[Shift]` warp boost), a warbly UFO hum, and a downward glowing plasma/tractor beam (`[F]`) that lifts and blasts cars, barrels, and security!
- **Experimental Sci-Fi Tech Playground**:
  - **Paired Drive-Through Stargate Portals**: Drive the Bin Truck, stolen cars, Mech, UFO, or walk straight through glowing Stargates Alpha & Beta to warp instantaneously across the base!
  - **Destructive Sweeping Energy Beam Rig**: Activate the emitter console (`[E]`) to sweep a destructive plasma beam across the test lane.
  - **Anti-Gravity Levitation Pad**: Float weightlessly 11m into the air!
  - **Experimental Black Hole Generator & Stealable Blueprints**: Activate the reactor (`[E]`) to unleash a roaring Black Hole on base, AND steal the **Singularity Compactor Blueprints** (`[E]`) — now the official prerequisite for unlocking the Tier 3 Singularity Compactor at the Depot!
- **Armed Base Security Forces**: Area 51 security troopers, MIB Commandos, and Armored Security Humvees now fire visible tracer rounds, glowing cyan plasma rifle bolts, and warning rockets at high menace.
- **Real Alien Beam-Ups & Glowing Radioactive Sludge Bins**: Delivered Roswell Grey Aliens now get genuinely **beamed straight up** into a hovering Mothership tractor beam at the Launch Pad, and ~40% of Sector 51 kerb wheelie bins bubble with glowing neon-green radioactive sludge!
- **New Side Job — Conspiracy Nutter Smuggling (Moral Choice)**: Scoop tinfoil-hat Conspiracy Nutters hanging outside the perimeter fence and choose to smuggle them to the **Discreet Secret Drop** behind Hangar 18 (`+$220`) OR snitch them out to **Base Security** (`+$120` & `-25 Menace`)!

### Bug Fixes & Other Changes
- **Fixed Infinite Passenger / Mech-Transform Exploit & Mech Dump/Eject**: Delivered passengers are permanently retired so transforming to Mech can never duplicate paying passengers, and transforming into Mech mode now triggers a full hopper dump/eject (including ejecting any black hole inside!).
- **Mech Appearance Matches Truck Damage**: The Bipedal Bin-Mech now displays the exact same 4-tier procedural mud, grime, scratches, rust, scorch marks, and cracked visor as the Bin Truck (cleaning back to mint on Depot repair).
- **Fixed Hangar Roof Collisions**: Added solid walk-on roof decks to all 4 drive-through hangars so the Mech lands cleanly on top without falling through.
- **True Open-Sky Interior Windows & Smashable Servo ATM**: Removed boxy shadow-box inner walls/ceilings behind interior windows in favor of wide open exterior sky & landscape parallax, and replaced the Servo's Bin Blaster arcade cabinet with a punchable/interactive **ATM** that spits out `$55–$85` cash (once per shift).
- **Sleek Non-Overlapping Dual-Arm Range Brackets**: Replaced the overlapping filled yellow circles on Tier 4 Dual Doc-Ock Arms with clean outward-facing curved arc brackets.
- **Fixed Upgrade Menu Scrolling & Full Gamepad Navigation**: Fixed the 60fps `scrollIntoView` snap-back bug and enabled mouse-wheel, scrollbar, keyboard, and gamepad navigation across every upgrade (including unaffordable and blueprint-locked tiers).

## [0.5.0] - 2027-01-01

### New Neighbourhood — Sector 51 Secret Base (Area 51)
- **Nevada Desert Military Base**: Baked red-sand hardpan terrain, concrete military tarmac with yellow hazard chevrons & runway stencils, 32 flat-topped red Nevada mesas, chainlink/barbed-wire `TOP SECRET` perimeter fencing, Test Site Alpha crater, saguaro cacti, 7 destructible military radar watchtowers, and Mojave Desert day/sunset/alien-glow night sky palette.
- **4 Drive-Through Aircraft Hangars with Parked UFOs**: Roads run directly in and out of **Hangar 18**, **Hangar 51**, **Hangar 23**, and **Hangar 09**, each featuring `14m`-wide open drive-through portals, vaulted corrugated-steel roofs, overhead hangar lights, and a glowing metallic Flying Saucer parked in the side bay — plus 4 grabbable/yeetable **Mini Scout UFOs**.
- **Timed Security Laser Gates & Glowing Green Waste Barrels**: Dodge 7 cycling laser security gates across base roads and hangar approaches (or ram a pylon at speed to short-circuit the gate!) and scoop or smash 26 glowing neon-green **Radioactive Waste Barrels** that rupture into neon ooze bursts.
- **Military Barracks, Roswell Greys, Men in Black & Hazmat Tip Crew**: 22 alternating Quonset Hut & Concrete Bunker military barracks with classic kerb wheelie bins, wandering **Roswell Grey Aliens**, sleek **Men in Black** black interceptors and sunglasses/Neuralyzer agents (10-unit response force), and yellow-suited **Hazmat Disposal Tech** tip workers (`Dr. Glow`, `Hazmat Kev`, `Geiger Dave`).
- **2 New Area 51 Side Jobs**:
  - **👽 Roswell Alien Smuggling**: Scoop up hiding Roswell Grey Aliens and deliver them to the **Secret UFO Launch Pad** (`🛸`) & honk `[H]` for `$185` each!
  - **☢️ Hazmat Containment Courier**: Haul nervous Hazmat Scientists with glowing specimen crates to **Containment Bunker Alpha** (`☢️`) & honk `[H]` for `$175` each!
- **Area 51 Pocket Interiors**: 3 military barracks interior variations, Area 51 PX & Fuel Depot, Area 51 Motor Pool, Military Brig, Nevada desert 3D parallax windows with a hovering UFO, and the brand-new **Hangar 18 Alien Containment Lab** (interactive glowing Roswell Grey stasis tank, Big Red Classified Button, glowing alien energy fridge, and MIB/scientist NPCs).
- **Unlock & Sandbox Option**: Clearing all bins in Mt. Snowy Alpine Resort unlocks Sector 51 Secret Base — plus a new **"🔓 Unlock All Neighbourhoods"** button in Main Menu Settings lets you jump straight into any neighbourhood anytime!

## [0.4.2] - 2027-01-01

### Visual & UI Polish
- **Restored Shift Clock to HUD**: Added a dedicated, high-contrast Shift Clock pill (`🌅 6:00 AM` → `☀️` → `🌇` → `🌙 CURFEW`) back into the top-left HUD bar alongside Cash, Debt, Audio, Menu, and FPS.
- **Seamless Truck & Hopper Grime Textures**: Removed the bolted-on tile/rivet grid lines from both the exterior truck paintwork and interior hopper steel so the truck stays cleanly painted when fresh and builds up seamless organic mud, bin-juice stains, scrapes, rust, and scorch damage as it wears down.
- **Organic Compacted Hopper Bale Textures**: Replaced the remaining blocky colored-triangle vertex-color collage on compacted people/mixed loads with smooth, cached procedural textures (matted dark rubbish, crimson gore & torn fabric when Blood & Gore is ON, or compressed folded clothing when OFF).
- **Blood & Gore Enabled by Default**: Turned Blood & Gore **ON** by default (still freely toggleable in Main Menu Settings and the Pause Menu).

## [0.4.1] - 2027-01-01

### Visual & Gameplay Upgrades
- **Procedural Building Exterior & Tree Textures**: Added a cached procedural texture library (`brick`, `weatherboard`, `stucco`, `timber_log`, `tiles`, `corrugated`, `shingle`, sectional garage doors, tree bark, and leafy foliage) applied across houses, commercial storefronts, landmarks, and trees in all 3 neighbourhoods.
- **3D Parallax Shadow-Box Diorama Windows**: Upgraded interior windows from flat paintings into genuine `0.85m`-deep recessed 3D shadow-box alcoves with real punched wall openings, inner sills/mullions, and 3 parallax depth layers (sky/sun/moon, hills/ocean/peaks, foreground trees/palms/pines/cabins) that shift naturally as you walk past!
- **Procedural Hopper Interior Grime & Wear**: Extended the 4-tier procedural truck damage texture system to the inside of the hopper (floor, inner walls, bulkhead, tailgate, and compactor paddle), building up realistic grime, bin-juice stains, scrapes, and rust that clean back to fresh steel on Depot repair.
- **Zero HP Ends Shift + Medical Bill**: Dropping to `0 HP` on foot now ends the current shift and charges a `$120` Medical Bill (adding to Council Debt if unaffordable) instead of silently reviving mid-shift.
- **Longer-Lasting Drunk Effects**: Slowed sober-up decay rate so bar drinks last noticeably longer while keeping drunk torso sway realistically bounded.

### Bug Fixes
- **Fixed Cross-Dimensional Outdoor Attacks Indoors**: Outdoor locals near `(0, 0)` no longer attack the player while inside a pocket interior at `y = -180`.
- **Fixed Seamless Textured Interior Floors**: Replaced multi-mesh floorboards and Servo tile/dot meshes with single seamless `CanvasTexture`-mapped quads (zero light gaps, zero weird floating tile squares, fewer triangles).
- **Fixed Interiors Polish**: Removed wall-clipped signs inside houses, fixed house dining chair orientation to face each other across the table, blocked indoor NPCs from being punched through partition walls, added live colliders for standing Servo racks/standees, and suppressed Alpine snowfall particles while indoors.
- **Fixed Building Exit Camera & Jail Escape Spawn**: Added exterior camera-vs-building wall ray clamping + clean sidewalk step-out on exit, and fixed the mid-frame room bounds clamp that previously warped wall-punch jail escapees to the middle of the neighbourhood.
- **Fixed Exterior Physics & Signage**: Added solid on-foot collisions to picket fences (still punchable & vehicle-smashable), added solid pitched/stepped roof colliders to houses (plus Mech rooftop standing support), fixed 3-hit fuel pump punching with blast damage/menace/local reactions, fixed extreme drunk torso folding, and auto-fitted all exterior shop/landmark signs (`SNOWY PEAK FUEL & HOT CHOC`, etc.).

## [0.4.0] - 2027-01-01

### Pocket Interiors Overhaul
- **Solid Furniture Collisions & Persistent Shift State**: Added 2D AABB colliders to all indoor walls, counters, tables, couches, beds, shelves, and gym gear so the driver no longer walks through furniture. Leaving and re-entering any building during a shift now preserves knocked-over props, knocked-out NPCs, looted fridges/cabinets/donuts, TV channels, jukebox toggle state, and jail cell state.
- **Framed Scenic Windows, Auto-Fit Signage & Balanced Lighting**: Added framed windows with time-of-day tinted neighbourhood views outside, auto-scaled high-contrast signage so text never clips or washes out, and replaced blown-out glossy white tile floors with matte, venue-specific flooring and balanced low-bloom lighting.
- **Exit Camera Fix**: Exiting a building now pulls the camera cleanly outside the building facade instead of spawning inside the wall.
- **Multi-Room Neighbourhood-Themed Houses**: Houses now feature distinct Sunnyvale (Aussie suburbia), Bayside (coastal villa), and Alpine (timber ski chalet) interiors with 3 design variations per neighbourhood, residential wooden front doors, and 4 real rooms — Lounge (sittable couch, watchable channel-cycling TV, working crouch-cover behind the couch), Kitchen/Dining (sittable chairs, raidable fridge), Bedroom (nap on the bed to heal & refill stamina), and Bathroom (usable toilet, refreshing shower, and lootable medicine cabinet).
- **Enterable Council Depot Workshop**: Added an enterable Council Depot Workshop & Office doorway in all 3 neighbourhoods featuring Foreman Gazza, free coffee thermos, and an interactive Upgrade & Shift Desk.
- **Police Station Indoor Holding Cell**: Replaced the outdoor jail cell wing with an integrated Holding Cell wing inside the Police Station interior with 3 escape routes (smash cracked cell wall, pry air vent, snatch cell keys / pick lock, or bribe the desk officer for `$80`).
- **Sunset Beach Tavern Overhaul, Jukebox & Drinking**: Unified exterior and interior signage as **Sunset Beach Tavern**, rebuilt the exterior cleanly without roof/sign clipping, added a catchy procedural surf/pub-rock jukebox track toggled by smacking the jukebox, and added repeatable bar drinks causing progressive drunk visuals, wobbly on-foot & driving physics, gradual sobering over time, and vomiting at 10 drinks!
- **Beachside Cafe & Iron Bin Gym**: Added seated café customers at tables, upgraded Gym treadmills with detailed decks/handrails/consoles, made treadmills and weight racks usable, and populated the Gym with animated working-out gym-goers.

### World, Vehicle & Gameplay Changes
- **Servo Exterior & Destructible Fuel Pumps**: Moved the Servo promo board clear of the entrance doorway and added a full fuel forecourt island with 3 destructible, chain-exploding fuel pumps in every neighbourhood.
- **Procedural Bin Truck Damage & Dirt Textures**: Upgraded truck damage visuals with 4 tiers of procedurally generated mud, grime, scratches, rust, scorch marks, spiderweb cracked windshield glass, and crooked bumper/exhaust/mirror deformation — cleanly restored on Depot repair.
- **Debt System & Jail Fine**: Unaffordable fines (illegal dumping, hospital bills, tow fees, and a new `$200` Jail Processing Fine on arrest) now accrue into a persistent Council Debt shown in the HUD and automatically paid off first from end-of-shift earnings.
- **Wood Chipper / Compactor Interlock**: The Wood Chipper (`[X]`) must now be switched OFF before activating the Compactor (`[R]`).
- **Bug Fixes**: Fixed stiff airborne-gliding when walking through the Sunnyvale duck pond (now wades smoothly with solid ground contact) and added physical crunch/knockback collisions to Alpine ski slope safety fences, slalom gates, and fallen timber logs.

## [0.3.0] - 2027-01-01

### New Features
- **Enterable Pocket Interiors Across All 3 Neighbourhoods**: Walk up to any glowing welcome mat on foot and press `[E]` (or Gamepad `A`) to step inside spacious, zero-overworld-FPS-cost low-poly interiors with smooth fade transitions and room-clamped camera!
  - **9 Distinct Interior Templates**: Servo (order Pies & Iced Coffee, play the *Bin Blaster* arcade cabinet, trash snack shelves), Suburban/Coastal/Alpine Houses (seeded per house, raid the fridge, hide behind the couch to cool menace, brawl startled homeowners & smash the footy TV), Bayside Beach Bar (buy Pub Schnitty, smack the jukebox, start bar brawls), Beachfront Cafe, Bayside Gym (swing the heavy punching bag, buy protein shakes), Grand Hotel Lobby (ring the reception bell, power nap), Police Station Lobby (pinch the Sergeant's glazed donut or bribe $80 to wipe your menace & police pursuit), Alpine Hot Choc Chalet, and Summit Après-Ski Lodge (fireplace hearth & fondue bar).
  - Demolished houses cleanly disable their front doorway until the next shift.

### Changes
- **Simplified Graphics Presets (`LOW` & `HIGH`)**: Removed the `MEDIUM` preset and raised `camera.far` past the 390m sky dome on both presets to eliminate sky-clipping visual glitches.

## [0.2.2] - 2027-01-01

### Bug Fixes & Polish
- **Level 1 Wood Chipper + Unshreddable Cars**: Cars loaded while the Level 1 Wood Chipper is active now retain their hopper capacity (never falsely draining to 0%) and can always be dumped at the Tip or onto the road.
- **Smooth Un-Stuckable Alpine Ski Jumps**: Replaced the rigid static box colliders on the 4 Alpine ski jump kickers with smooth terrain height profiles + downhill takeoff launch boosts so the Bin Truck glides cleanly over jumps from any angle and launches smoothly for big air without ever getting trapped.
- **Overhauled Hopper Rubbish Visuals & Non-Clumping Physics**:
  - Removed the rainbow geometric triangle-quilt slab for loose rubbish — uncompacted loads now display up to 96 richer 3D physical trash bags, boxes, cartons, cans, newspapers, and scraps (`castShadow = false` for high performance).
  - Compacted waste now displays as a cohesive dark lumpy garbage bale only after pressing Compact (`[R]`).
  - Added fast pairwise 3D soft-sphere separation and per-piece friction/inertia variation to loose hopper rubbish (and riding occupants) so objects stack and spread naturally around corners instead of converging into a single overlapping point.

## [0.2.1] - 2027-01-01

### Improvements & Fixes
- **Wood Chipper Tier 2 Upgrade**: Split Wood Chipper into 2 levels at the Council Depot — **Lv 1 (`$520`)** shreds trees, rubbish, props, and people (bounces off cars with sparks!), while **Lv 2 Industrial Car-Shredder (`$950`)** shreds entire cars and chops faster.
- **Discreet Retracting Blades**: Wood chipper drums now tuck completely inside recessed inner hopper-wall slots when switched OFF, never poking through the outer truck walls.
- **Airborne Shredding Plume Particles**: Added material-colored temporary airborne plumes launching out the rear chute while shredding (golden sawdust & leaves for trees, crimson mist for gore, rainbow confetti puffs for clean mode, metallic smoke & sparks for cars, dusty trash clouds for rubbish).
- **Wood Chipper Idle & Grinding Audio**: Upgraded wood chipper synth with a clear subtle idle blade whir when ON and an aggressive distorted grinding roar while actively chewing through material.
- **GitHub Release Workflow Fix**: Passed explicit `--repo "$GH_REPO"` to `gh release` commands so the automated offline HTML release publishes cleanly without requiring a local `.git` directory in the release job.

## [0.2.0] - 2026-12-31

### New Features
- **Wood Chipper Attachment Upgrade (`[V]` / `D-Pad Down`)**: Purchasable at the Council Depot. Toggle ON to extend spinning saw drums out of the hopper walls and shred anything fed into the hopper out the rear chute into persistent instanced woodchip mulch, clothing confetti, metallic scraps, or optional gore. Shredding trees creates legal wood mulch (no illegal dumping fines, though spraying locals annoys them).
- **Encoded Save Export & Import**: Export or import your save via non-human-readable `BTS1-...` transfer codes (copy/paste clipboard or `.bts` file download/upload) in the Title Menu Settings.
- **Graphics Quality Presets (`Low / Medium / High`) & FPS Counter**: Live-switchable performance presets with lazy zero-overhead PostFX, draw-call batching, shadow throttling, distance culling, and an optional on-screen FPS counter.
- **Neighbourhood Tip Workers & Waypoint Beacon**: Distinct Tip Workers in Sunnyvale, Bayside, and Alpine who dodge incoming trucks, wave, tidy up dumped loads, and joke if a coworker is knocked out; larger Pause Menu map with placeable 3D sky-beam waypoint.
- **Car-Loading Hopper & Scrap Cube Crushing**: Max-tier hopper + heavy-duty arm can load cars into the hopper and crush them into scrap-metal cubes.
- **Durability on All Neighbourhood Cars** & **Steeper Alpine Ski Slopes with Buried Injured Skiers**.

### Bug Fixes
- Fixed squished/incapacitated passengers returning to life when dumped outside the Tip (they now remain permanently lifeless, or tumble out as gore chunks when Blood & Gore is enabled).
- Fixed subtle clicking and clipping in the Title Menu audio by muting the parked diesel engine on the menu, eliminating Web Audio envelope discontinuities, and adding a sample-accurate lookahead music scheduler.
- Fixed side-job infinite money exploit on stuck passengers, AI traffic menace misattribution, "Kerb Nuisance" typo, Upgrade Menu scrolling, and the inverted Skatepark Quarter-Pipe.

## [0.1.0] - 2026-12-29

### Initial Release
- Playable 3D suburban bin-truck sandbox with Sunnyvale Suburbs, Bayside Heights, and Mt. Snowy Alpine Resort.
- Left-hand traffic, left-side hydraulic grabber arm, compactor & miniature black hole singularity, Bipedal Bin-Mech + Jetpack, on-foot driver + jailbreak, vehicle hijacking, side jobs, dynamic day/night cycle, and standalone offline HTML build.
