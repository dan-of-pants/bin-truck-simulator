# Changelog

All notable changes to **Bin Truck Simulator** are documented here.
Each version bumped in `package.json` is automatically packaged with the standalone `bin-truck-simulator-offline.html` file and published to GitHub Releases on push to `main`.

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
