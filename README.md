# 🚛 Bin Truck Simulator — 3D Mischief Edition

A chaotic, physics-driven Australian suburban bin-truck sandbox built from scratch with **Three.js**, **cannon-es**, **TypeScript**, and the **Web Audio API**.

Collect every wheelie bin in town before the 9:00 PM Council Depot curfew — or moonlight as a school bus / ambulance / lifeguard / taxi, hijack neighbourhood cars, outrun the council police, transform your truck into a jetpack-equipped bipedal mech, or compress garbage so densely you accidentally tear open a miniature black hole.

**▶ Play in your browser:** [https://dan-of-pants.github.io/bin-truck-simulator/](https://dan-of-pants.github.io/bin-truck-simulator/)

> **100% procedural & zero external assets** — every 3D mesh, canvas texture, sound effect, and the title-screen ska/funk soundtrack is generated purely in code.

---

## ✨ Features

### 🏘️ Three Distinct Neighbourhoods
- **Sunnyvale Suburbs:** Leafy Australian suburbia with cul-de-sacs, backyard BBQs, trampolines, fire hydrants, a duck pond, bin chickens, Sunnyvale Primary School, Suburb General Hospital, Suburb Servo, Police Station, Tip, and Council Depot.
- **Bayside Heights** *(unlocked by clearing 100% of Sunnyvale bins)*: A sun-bleached coastal resort town with 22 modern flat-roof villas, palm-lined boulevards, a marina boardwalk & lagoon, narrow single-lane side streets, bin-blocking parked cars, Lycra cyclist pelotons, a beachfront esplanade (Grand Hotel, Beachside Cafe, Sunset Bar, Muscle Gym, high-rise apartments, destructible lifeguard towers, sunbathers, surfboards, soft sand traps), and a **drivable sloped ocean**.
- **Mt. Snowy Alpine Resort** *(unlocked by clearing 100% of Bayside Heights bins)*: A snow-blanketed timber chalet village with slippery black-ice physics, a frozen skating rink, boggy roadside snowbanks, smashable/grabbable snowmen, zooming road-crossing skiers, gentle snowfall, a **drivable 22 m ski mountain slope**, and a working **aerial Ski Lift** whose moving chairs you can grab with your bin truck arm to ride all the way to the Summit Après-Ski Lodge.

### 🦾 Hydraulic Grabber Arm, Hopper Physics & Side Jobs
- **Universal Claw:** Grab wheelie bins, garden gnomes, flamingos, letterboxes, surfboards, bin chickens, ducks, grumpy locals, police officers — and at high arm tiers, **entire cars, lifeguard towers, and houses**. Release mid-swing to **yeet** anything across the street.
- **Physical Hopper & Compactor:** Loose rubbish and live passengers bounce around inside the open hopper. Use the compactor to crush down volume — or push a Tier 3 Singularity Compactor too far and spawn a **miniature black hole** you have 10.5 seconds to eject onto the road before it swallows your truck.
- **Moonlighting Side Jobs:** Scoop waiting passengers into the hopper, drive to their destination, stop, and honk (`H`) to let them scramble out:
  - *Sunnyvale:* **School Bus Runs** (kids head home at evening curfew!) & **Ambulance ER Runs**.
  - *Bayside Heights:* **Lifeguard Rescues** (scoop struggling swimmers from the ocean back to safe sand) & **Taxi Fares** (deliver beachgoers to the Hotel, Cafe, Bar, or Gym).
  - *Mt. Snowy Alpine Resort:* **Ski Patrol Mountain Rescue** (haul stranded injured skiers to Ski Patrol First Aid) & **Après-Ski VIP Shuttle** (ferry luxury fur-coat VIPs up the Ski Lift to the Summit Après-Ski Lodge or Village Hot Choc Chalet).
- **Illegal Dumping & Witnesses:** Hold the dual-button dump combo (`Shift + Q` / `LB + X`) to dump rubbish anywhere on the road — blocking traffic and angering locals. Nearby witnesses pull out their phones to call the Council for a fine unless you silence or bribe them (`$25`) first.

### 🔧 Council Depot, Day/Night Cycle & Durability
- **Gradual Dawn → Night Shift Clock (`1 in-game minute = 1 real second`):** Shifts start at **6:00 AM Dawn** at the Council Depot. The Tip closes at **8:00 PM**, and the truck must return to the **Council Depot by 9:00 PM** or incur a retrieval fee.
- **Bin Truck Damage & Repairs:** Heavy crashes, police rams, explosions, and falling rubble scuff up and damage your truck. Visit the **Council Depot** (next to the Tip) anytime during a shift to repair your truck, end your shift, or buy **12 upgrades**:
  - Hopper Capacity (Lv 1–3)
  - Super Compactor → Singularity Black Hole Press (Lv 1–3)
  - Hydraulic Grabber Arm → Doc-Ock Tentacle → **Dual Doc-Ock Left + Right Arms** (Lv 1–4)
  - Turbo Overdrive (Lv 1–2)
  - Reinforced Bullbar & Chassis Armor (Lv 1–3)
  - Amphibious Submersible Mode
  - Bipedal Bin-Mech Transform (`M`) & Twin Mech Jetpack
  - Radio Truck Sky-Drop Summon (`R` on foot)
  - Hi-Vis Kevlar Vest, Driver Stamina & Council Brawler Gloves

### 🦺 On-Foot Exploration, Car Hijacking, Police & Jailbreaks
- **Hop Out Anytime (`G`):** Walk, sprint (stamina-driven), jump, swim at the ocean surface, crouch/hide (`C`), punch/shove/KO locals & cops (`F`), heal at the Servo with a Pie & Iced Coffee (`$15`), or **hijack and drive any neighbourhood car or police cruiser** (each with its own horn sound, plus working sirens on stolen cruisers).
- **Finite Police Force & Jailbreak Shifts:** Each neighbourhood has a finite police force (ruining cruisers in deep water, binning, or KO'ing officers depletes them). If police pull you from your cab, you can sprint, shove free, or hide while the arrest struggle bar fills — get busted and your next shift starts locked inside the Police Station jail cell with multiple escape routes.
- **Customizable Options:** Toggle **Arm Range Circles**, **Bloom**, **Audio Mute**, and optional **Blood & Gore** *(off by default)* from the Title Menu Settings or Pause Menu (which also includes a full neighbourhood map).

---

## 🎮 Controls

Full **Keyboard + Mouse** and **Gamepad** (Xbox / PlayStation / Switch Pro) support:

| Action | Keyboard / Mouse | Gamepad |
| --- | --- | --- |
| Drive / Walk / Swim | `W A S D` or Arrow Keys | Left Stick / `RT` & `LT` |
| Brake / Handbrake | `S` / `Space` (car drift) | `LT` / `B` |
| Turbo Boost (Truck / Mech) / Sprint (On Foot) | `F` (Truck) / `Shift` (On Foot) | `LB` |
| Grab / Interact / Depot / Tip / Jump (On Foot) | `E` or `Space` | `A` |
| Yeet Held Item | `Q` | `X` |
| Compact Hopper / Radio Sky-Drop (On Foot) | `R` | `B` |
| **Dump Rubbish Anywhere / Eject Black Hole** | `Shift + Q` (or `Ctrl + Q`) | `LB + X` (or `RB + X`) |
| Horn / Side-Job Drop-Off / Police Siren Toggle | `H` | `RS` / `L3` |
| Exit / Enter Bin Truck or Hijack Car | `G` | `D-Pad Up` |
| Transform Bipedal Bin-Mech | `M` | `D-Pad Down` |
| Punch / Shove (On Foot) / Mech Jetpack | `F` or Left-Click | `X` / `LB` |
| Crouch / Hide (On Foot) | `C` | `B` |
| Orbit / Zoom Camera | Drag Mouse / Scroll Wheel | Right Stick |
| Recenter Camera / Toggle Arm View | `V` / `C` | `R3` / `Y` |
| Toggle Shift Checklist | `Tab` | — |
| Pause & Full Neighbourhood Map | `Esc` | `Start` |

---

## 🛠️ Running Locally & Building

Requires **Node.js 18+**.

```bash
# Install dependencies
npm install

# Start local dev server (http://localhost:5173)
npm run dev

# Type-check and build production web bundle into dist/
npm run build

# Build a single standalone offline HTML file (release/bin-truck-simulator-offline.html)
npm run build:offline
```

To play completely offline on any computer without running a server, run `npm run build:offline` and open `release/bin-truck-simulator-offline.html` directly in any modern browser.

---

## 🧱 Tech Stack

- **Renderer:** [Three.js](https://threejs.org/) (flat-shaded procedural low-poly meshes, merged static geometry, instanced foliage/wheels/debris, selective UnrealBloom post-processing)
- **Physics:** [cannon-es](https://pmndrs.github.io/cannon-es/)
- **Audio:** Procedural Web Audio API synthesizer (diesel engine, reverse beep, 5 per-car horn timbres, directional police sirens, hydraulics, gibberish voices, and menu music)
- **Build & Deploy:** [Vite](https://vite.dev/) + TypeScript (`strict: true`) + GitHub Pages Actions workflow
