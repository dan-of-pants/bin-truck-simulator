# DESIGN.md — Bin Truck Simulator (3D Mischief Edition)

## 1. Concept & Tone
A silly, chaotic 3D low-poly suburban bin truck simulator inspired by *Untitled Goose Game* and *Goat Simulator*. The player drives a side-loader rubbish truck down a lively suburban street, operating a hydraulic claw that can grab wheelie bins—or anything else not bolted down, including grumpy residents.

## 2. Tech Stack (100% Code-First, Zero External Assets)
- **Framework:** Vite + TypeScript + Three.js
- **Physics:** `cannon-es` (rigid-body physics for truck, tipping bins, flying rubbish, and grabbable props)
- **Audio:** Web Audio API procedural synthesizer (no external audio files)
- **UI:** Lightweight HTML/CSS HUD overlay + 3D-projected floating speech bubbles
- **Controls:** Keyboard (WASD/Arrows + Arm keys) + HTML5 Gamepad API support

## 3. Procedural 3D Visuals
All geometry is generated in Three.js with bright, stylized flat-shaded/low-poly aesthetics:
- **The Truck:** Chunky cab, springy wheels, headlights, open-top rear hopper with an animated compactor paddle, and a 3-part articulated side-loader hydraulic arm with opening/closing pincer claws on the passenger (kerb) side.
- **Wheelie Bins:** Red (general), yellow (recycling), and green (garden) lidded bins. Lids hinge open when tipped; knocking them over spills colorful low-poly rubbish particles (cans, boxes, banana peels).
- **Mischief Props (All Grabbable):** Letterboxes, garden gnomes, plastic flamingos, lawnmowers, shopping trolleys, and traffic cones.
- **Grumpy Locals:** Stylized low-poly people (capsule torso, sphere head, swinging limbs, dressing gowns/hats). When grabbed, limbs flail rapidly.
- **The Suburb:** A drivable suburban street loop with kerbs, driveways, grassy verges, boxy houses, trees, parked cars, and a marked "Tip / Dump Zone" at the end of the route.

## 4. Core Mechanics
### Driving
- Weighty, slightly bouncy arcade-sim driving with reverse gear, horn (`H`), and exaggerated suspension tilt on sharp turns.
- Camera: Smooth third-person follow cam with an optional toggleable "Arm Cam" (`C`) that zooms toward the kerbside claw.

### Hydraulic Arm & Universal Grabber
- Ground reticle/highlight ring shows the claw's reach zone on the kerb side.
- **Simple One-Button + Manual Option:**
  - `Space` / `E` (or Gamepad `A`): Extend arm -> Clamp nearest grabbable object in zone -> Lift over cab -> Shake & dump into hopper -> Return arm.
  - `Q` (or Gamepad `X`): Early release / Yeet (lets players fling bins, props, or people mid-swing).
  - `R` (or Gamepad `B`): Trigger Hopper Compactor (squishes contents with cartoon bounce/particles and frees up hopper space).

### Grumpy Local AI & Reactions
- **Idle:** Strolling near driveways or watering lawns.
- **Annoyed:** Triggered if their bin is knocked over, their lawn is driven on, or a prop is stolen. They turn toward the truck, stomp over, shake their fist, and trigger floating speech bubbles + angry gibberish audio.
- **Grabbed:** Caught in the claw; arms/legs flail frantically with panic speech bubbles (*"OI! PUT ME DOWN!"*, *"I'M CALLING THE COUNCIL!"*).
- **Hopper'd:** Dropped into the hopper; awards a "Menace Bonus" and checks off mischief objectives.

## 5. Procedural Web Audio (`src/audio/synth.ts`)
- Diesel engine idle/rev (pitch shifts with RPM).
- Hydraulic arm whine (filtered sawtooth/noise when moving).
- Reversing beep (`beep-beep-beep` in reverse gear).
- Loud air horn (`H`).
- Bin clatter & rubbish spill sounds.
- Angry resident gibberish (short pitched-envelope blips synced to speech bubbles).
- Compactor crunch + comedic *boing* when non-bin items are squished.

## 6. UI & Game Loop
- **HUD:** Hopper fill %, Cash/Score, Menace Meter, Speedometer, and a collapsible "Shift Checklist" (e.g., *Empty 8 Bins*, *Bin 2 Grumpy Locals*, *Steal 3 Gnomes*, *Knock Over 4 Bins*).
- **End of Shift:** Dumping at the Tip Zone totals Official Pay + Mischief Bonuses.

## 7. Modular Folder Structure
- `src/main.ts` — App bootstrap, game loop, state management
- `src/truck/chassis.ts` — Driving physics, wheels, Gamepad + Keyboard input
- `src/truck/arm.ts` — Hydraulic arm state machine, universal grabber, yeet mechanic
- `src/truck/model.ts` — Procedural Three.js truck, hopper, compactor mesh
- `src/world/suburb.ts` — Street loop, kerbs, houses, trees, Tip Zone
- `src/world/props.ts` — Wheelie bins, rubbish spills, grabbable mischief props
- `src/world/locals.ts` — Grumpy resident AI, flail animation, anger triggers
- `src/audio/synth.ts` — Web Audio API sound effects
- `src/ui/hud.ts` — HUD overlay, Shift Checklist, 3D-to-2D speech bubbles