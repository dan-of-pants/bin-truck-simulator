# Changelog

All notable changes to **Bin Truck Simulator** are documented here.
Each version bumped in `package.json` is automatically packaged with the standalone `bin-truck-simulator-offline.html` file and published to GitHub Releases on push to `main`.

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
