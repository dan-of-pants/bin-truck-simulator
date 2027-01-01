import * as THREE from 'three';
import type { TruckVisualRig } from '../types.ts';
import { mergeStaticChildren } from '../utils/optimize.ts';

let cachedContactShadowTex: THREE.CanvasTexture | null = null;

export type TruckDamageTier = 0 | 1 | 2 | 3;

type PaintChannel = 'lime' | 'white' | 'orange';

interface TruckDamageTextureSet {
  lime: THREE.CanvasTexture;
  white: THREE.CanvasTexture;
  orange: THREE.CanvasTexture;
  windshield: THREE.CanvasTexture;
  hopperInner: THREE.CanvasTexture;
}

interface TruckDamageVisualState {
  currentTier: TruckDamageTier | -1;
  councilLimeMat: THREE.MeshStandardMaterial;
  cabWhiteMat: THREE.MeshStandardMaterial;
  safetyOrangeMat: THREE.MeshStandardMaterial;
  windshieldMat: THREE.MeshStandardMaterial;
  hopperInnerMat: THREE.MeshStandardMaterial;
  damageStage1: THREE.Group;
  damageStage2: THREE.Group;
  frontBumperGroup: THREE.Group;
  exhaustGroup: THREE.Group;
  droopMirrorGroup: THREE.Group;
}

const BASE_PAINT_HEX: Record<PaintChannel | 'windshield' | 'hopperInner', number> = {
  lime: 0xc4e028,
  white: 0xf4f6f0,
  orange: 0xff6b1a,
  windshield: 0x1a2c3d,
  hopperInner: 0x4a525c,
};

const BASE_PAINT_CSS: Record<PaintChannel, { top: string; mid: string; bot: string }> = {
  lime: { top: '#d2ec38', mid: '#c4e028', bot: '#aac61c' },
  white: { top: '#fafcf7', mid: '#f4f6f0', bot: '#dfe4db' },
  orange: { top: '#ff7e30', mid: '#ff6b1a', bot: '#e05510' },
};

const FALLBACK_TIER_TINT: Record<TruckDamageTier, number> = {
  0: 1.0,
  1: 0.93,
  2: 0.84,
  3: 0.72,
};

const damageTextureCache: Partial<Record<TruckDamageTier, TruckDamageTextureSet>> = {};
const truckDamageStateMap = new WeakMap<TruckVisualRig, TruckDamageVisualState>();

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function drawMudBlotch(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rng: () => number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  const lobes = 7 + Math.floor(rng() * 5);
  for (let i = 0; i <= lobes; i++) {
    const a = (i / lobes) * Math.PI * 2;
    const r = radius * (0.62 + rng() * 0.65);
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r * (0.65 + rng() * 0.45);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function drawBareMetalScratch(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  width: number,
  rng: () => number,
  includeRustRim: boolean,
): void {
  const steps = 6;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const jitter = i === 0 || i === steps ? 0 : (rng() - 0.5) * width * 3.2;
    pts.push([x0 + (x1 - x0) * t + jitter * 0.4, y0 + (y1 - y0) * t + jitter]);
  }

  const trace = (ox: number, oy: number): void => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0] + ox, pts[0][1] + oy);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i][0] + ox, pts[i][1] + oy);
    }
    ctx.stroke();
  };

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (includeRustRim) {
    ctx.strokeStyle = 'rgba(128, 52, 20, 0.52)';
    ctx.lineWidth = width * 2.5;
    trace(0.6, 0.9);
  }

  // Dark chipped-paint edge shadow
  ctx.strokeStyle = 'rgba(26, 30, 36, 0.72)';
  ctx.lineWidth = width * 1.45;
  trace(0.8, 1.1);

  // Bright exposed steel core
  ctx.strokeStyle = 'rgba(214, 224, 234, 0.92)';
  ctx.lineWidth = Math.max(0.9, width * 0.85);
  trace(0, 0);
}

function drawRustPatch(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rng: () => number,
  intensity: number,
): void {
  const grad = ctx.createRadialGradient(cx, cy, radius * 0.12, cx, cy, radius);
  grad.addColorStop(0, `rgba(116, 42, 16, ${(0.78 * intensity).toFixed(2)})`);
  grad.addColorStop(0.55, `rgba(156, 68, 26, ${(0.56 * intensity).toFixed(2)})`);
  grad.addColorStop(1, 'rgba(120, 48, 18, 0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  const specks = 10 + Math.floor(rng() * 10);
  for (let i = 0; i < specks; i++) {
    const a = rng() * Math.PI * 2;
    const dist = rng() * radius * 0.9;
    const r = 1.2 + rng() * (radius * 0.16);
    ctx.fillStyle =
      rng() < 0.55
        ? `rgba(102, 36, 14, ${(0.65 * intensity).toFixed(2)})`
        : `rgba(176, 86, 32, ${(0.52 * intensity).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * dist, cy + Math.sin(a) * dist, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function createPaintPanelTexture(
  channel: PaintChannel,
  tier: TruckDamageTier,
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const seedBase = channel === 'lime' ? 101 : channel === 'white' ? 307 : 709;
    const rng = createSeededRng(seedBase * 31 + tier * 977);
    const palette = BASE_PAINT_CSS[channel];

    // 1. Crisp painted council base coat with subtle top-to-bottom paint sheen
    const baseGrad = ctx.createLinearGradient(0, 0, 0, size);
    baseGrad.addColorStop(0.0, palette.top);
    baseGrad.addColorStop(0.55, palette.mid);
    baseGrad.addColorStop(1.0, palette.bot);
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, size, size);

    // Subtle micro-grain paint texture so large panels feel painted rather than flat plastic
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    for (let i = 0; i < 45; i++) {
      ctx.fillRect(rng() * size, rng() * size, 3 + rng() * 14, 1.5);
    }

    // 2. Crisp panel seam lines & rivet detail (present on all tiers, weathered on higher tiers)
    const seamPositionsX = [64, 128, 192];
    const seamPositionsY = [46, 198];
    const seamAlpha = tier === 0 ? 0.22 : 0.3;

    ctx.lineWidth = 1.5;
    for (let i = 0; i < seamPositionsX.length; i++) {
      const sx = seamPositionsX[i];
      ctx.strokeStyle = `rgba(18, 24, 28, ${seamAlpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, size);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.beginPath();
      ctx.moveTo(sx + 1.5, 0);
      ctx.lineTo(sx + 1.5, size);
      ctx.stroke();
    }
    for (let i = 0; i < seamPositionsY.length; i++) {
      const sy = seamPositionsY[i];
      ctx.strokeStyle = `rgba(18, 24, 28, ${(seamAlpha * 0.9).toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(size, sy);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      ctx.beginPath();
      ctx.moveTo(0, sy + 1.5);
      ctx.lineTo(size, sy + 1.5);
      ctx.stroke();
    }

    // Small industrial rivets along panel borders & seams
    const rivetXs = [10, 56, 72, 120, 136, 184, 200, 246];
    const rivetYs = [12, 38, 54, 124, 190, 206, 244];
    for (let ix = 0; ix < rivetXs.length; ix++) {
      for (let iy = 0; iy < rivetYs.length; iy++) {
        const rx = rivetXs[ix];
        const ry = rivetYs[iy];
        // Keep rivets neatly along seams/edges rather than an overly busy grid
        if (iy === 3 && ix !== 0 && ix !== 7 && ix !== 3 && ix !== 4) continue;
        ctx.fillStyle = 'rgba(20, 26, 32, 0.28)';
        ctx.beginPath();
        ctx.arc(rx + 0.7, ry + 0.8, 1.9, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
        ctx.beginPath();
        ctx.arc(rx, ry, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Tier 1+: Lower-body road grime, mud splatters, wheel-arch streaks & light kerb scrapes
    if (tier >= 1) {
      const mudHeight = tier === 1 ? 0.34 : tier === 2 ? 0.48 : 0.62;
      const mudTop = size * (1 - mudHeight);
      const grimeGrad = ctx.createLinearGradient(0, mudTop, 0, size);
      grimeGrad.addColorStop(0.0, 'rgba(78, 56, 34, 0.0)');
      grimeGrad.addColorStop(
        0.52,
        `rgba(76, 54, 32, ${(tier === 1 ? 0.28 : tier === 2 ? 0.44 : 0.62).toFixed(2)})`,
      );
      grimeGrad.addColorStop(
        1.0,
        `rgba(54, 38, 22, ${(tier === 1 ? 0.58 : tier === 2 ? 0.76 : 0.9).toFixed(2)})`,
      );
      ctx.fillStyle = grimeGrad;
      ctx.fillRect(0, mudTop, size, size - mudTop);

      // Upward wheel-arch dirt spray streaks near lower flanks
      const streakCount = tier === 1 ? 14 : tier === 2 ? 22 : 30;
      for (let i = 0; i < streakCount; i++) {
        const sx = rng() * size;
        const sy = size - rng() * (size * (0.14 + tier * 0.08));
        const len = 14 + rng() * (22 + tier * 10);
        const angle = -Math.PI * 0.5 + (rng() - 0.5) * 0.95;
        ctx.strokeStyle =
          rng() < 0.5
            ? `rgba(68, 48, 28, ${(0.24 + tier * 0.1).toFixed(2)})`
            : `rgba(92, 68, 40, ${(0.22 + tier * 0.09).toFixed(2)})`;
        ctx.lineWidth = 1.6 + rng() * 3.0;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(angle) * len, sy + Math.sin(angle) * len);
        ctx.stroke();
      }

      // Organic mud splatter droplets
      const splatCount = tier === 1 ? 30 : tier === 2 ? 56 : 82;
      for (let i = 0; i < splatCount; i++) {
        const bias = Math.pow(rng(), tier === 1 ? 0.55 : tier === 2 ? 0.7 : 0.85);
        const cx = rng() * size;
        const cy = size * (1 - (1 - bias) * (0.42 + tier * 0.18));
        const r = 2.2 + rng() * (tier === 1 ? 6.5 : tier === 2 ? 10.5 : 13.5);
        const mudCol =
          rng() < 0.45
            ? `rgba(72, 50, 28, ${(0.45 + rng() * 0.35).toFixed(2)})`
            : rng() < 0.8
              ? `rgba(98, 72, 42, ${(0.4 + rng() * 0.35).toFixed(2)})`
              : `rgba(48, 34, 20, ${(0.5 + rng() * 0.35).toFixed(2)})`;
        drawMudBlotch(ctx, cx, cy, r, rng, mudCol);
      }

      // Light kerb scrape scratches along lower flanks & bumper edge
      const lightScrapes = tier === 1 ? 6 : 9;
      for (let i = 0; i < lightScrapes; i++) {
        const x0 = rng() * (size * 0.72);
        const y0 = size * (0.72 + rng() * 0.24);
        const dx = 24 + rng() * 58;
        const dy = (rng() - 0.5) * 14;
        drawBareMetalScratch(ctx, x0, y0, x0 + dx, y0 + dy, 1.1 + rng() * 0.8, rng, false);
      }
    }

    // 4. Tier 2+: Heavy bare-metal gouges, rust blooms & dark impact dents/smudges
    if (tier >= 2) {
      // Impact dent shadow/highlight smudges
      const dentCount = tier === 2 ? 5 : 9;
      for (let i = 0; i < dentCount; i++) {
        const dx = 20 + rng() * (size - 40);
        const dy = 26 + rng() * (size - 52);
        const dr = 14 + rng() * 20;
        const dentGrad = ctx.createRadialGradient(dx - dr * 0.2, dy - dr * 0.2, 2, dx, dy, dr);
        dentGrad.addColorStop(0, `rgba(18, 22, 26, ${(tier === 2 ? 0.34 : 0.48).toFixed(2)})`);
        dentGrad.addColorStop(0.65, `rgba(24, 28, 32, ${(tier === 2 ? 0.16 : 0.26).toFixed(2)})`);
        dentGrad.addColorStop(1, 'rgba(24, 28, 32, 0.0)');
        ctx.fillStyle = dentGrad;
        ctx.beginPath();
        ctx.arc(dx, dy, dr, 0, Math.PI * 2);
        ctx.fill();

        // Dent crease highlight on opposite rim
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(dx + dr * 0.1, dy + dr * 0.1, dr * 0.55, 0.2, 1.6);
        ctx.stroke();
      }

      // Rust patches around seams & lower panels
      const rustCount = tier === 2 ? 8 : 15;
      for (let i = 0; i < rustCount; i++) {
        const rx = i < 4 ? seamPositionsX[i % seamPositionsX.length] + (rng() - 0.5) * 14 : rng() * size;
        const ry = size * (0.25 + rng() * 0.72);
        const rr = 10 + rng() * (tier === 2 ? 16 : 24);
        drawRustPatch(ctx, rx, ry, rr, rng, tier === 2 ? 0.8 : 1.0);
      }

      // Long bare-metal silver gouges across cab & hopper panels
      const gougeCount = tier === 2 ? 8 : 14;
      for (let i = 0; i < gougeCount; i++) {
        const x0 = rng() * (size * 0.65);
        const y0 = size * (0.14 + rng() * 0.74);
        const dx = 42 + rng() * 88;
        const dy = (rng() - 0.5) * 44;
        drawBareMetalScratch(
          ctx,
          x0,
          y0,
          Math.min(size - 4, x0 + dx),
          THREE.MathUtils.clamp(y0 + dy, 6, size - 6),
          tier === 2 ? 1.8 + rng() * 1.4 : 2.4 + rng() * 2.1,
          rng,
          true,
        );
      }
    }

    // 5. Tier 3: Heavy soot/scorch gradients near grille/edges & deep bare-metal tears
    if (tier >= 3) {
      // Heavy engine-grille & panel-edge soot/scorch gradients
      const scorchCenters: Array<[number, number, number]> = [
        [size * 0.5, size * 0.88, 96],
        [size * 0.18, size * 0.28, 72],
        [size * 0.82, size * 0.42, 76],
        [size * 0.48, size * 0.16, 62],
      ];
      for (let i = 0; i < scorchCenters.length; i++) {
        const [sx, sy, sr] = scorchCenters[i];
        const scorchGrad = ctx.createRadialGradient(sx, sy, sr * 0.08, sx, sy, sr);
        scorchGrad.addColorStop(0.0, 'rgba(14, 15, 18, 0.84)');
        scorchGrad.addColorStop(0.45, 'rgba(42, 24, 16, 0.54)');
        scorchGrad.addColorStop(0.78, 'rgba(68, 36, 18, 0.22)');
        scorchGrad.addColorStop(1.0, 'rgba(20, 18, 16, 0.0)');
        ctx.fillStyle = scorchGrad;
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
      }

      // Deep torn-paint steel gashes with jagged exposed metal patches
      for (let i = 0; i < 6; i++) {
        const cx = 24 + rng() * (size - 48);
        const cy = 28 + rng() * (size - 56);
        const w = 18 + rng() * 34;
        const h = 5 + rng() * 11;
        const ang = (rng() - 0.5) * 0.9;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        ctx.fillStyle = 'rgba(28, 22, 18, 0.82)';
        ctx.fillRect(-w * 0.54, -h * 0.58, w * 1.08, h * 1.16);
        ctx.fillStyle = 'rgba(176, 190, 204, 0.9)';
        ctx.fillRect(-w * 0.45, -h * 0.35, w * 0.9, h * 0.7);
        ctx.strokeStyle = 'rgba(242, 248, 255, 0.85)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-w * 0.4, 0);
        ctx.lineTo(w * 0.4, 0);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function drawSpiderwebCrack(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  maxRadius: number,
  rayCount: number,
  ringCount: number,
  rng: () => number,
  shattered: boolean,
): void {
  const rayAngles: number[] = [];
  const rayLengths: number[] = [];
  for (let i = 0; i < rayCount; i++) {
    const baseAngle = (i / rayCount) * Math.PI * 2;
    rayAngles.push(baseAngle + (rng() - 0.5) * (Math.PI / rayCount) * 0.75);
    rayLengths.push(maxRadius * (0.58 + rng() * 0.55));
  }

  // Frosted white/cyan impact stress halo
  const stressGrad = ctx.createRadialGradient(cx, cy, 1, cx, cy, maxRadius * (shattered ? 0.55 : 0.36));
  stressGrad.addColorStop(0.0, shattered ? 'rgba(235, 248, 255, 0.82)' : 'rgba(220, 242, 255, 0.62)');
  stressGrad.addColorStop(0.45, shattered ? 'rgba(186, 222, 245, 0.38)' : 'rgba(176, 214, 240, 0.2)');
  stressGrad.addColorStop(1.0, 'rgba(176, 214, 240, 0.0)');
  ctx.fillStyle = stressGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, maxRadius * (shattered ? 0.55 : 0.36), 0, Math.PI * 2);
  ctx.fill();

  // Frosted shattered glass shard facets near core in Tier 3
  if (shattered) {
    for (let i = 0; i < rayCount; i++) {
      if (rng() > 0.58) continue;
      const a0 = rayAngles[i];
      const a1 = rayAngles[(i + 1) % rayCount];
      const rInner = maxRadius * (0.08 + rng() * 0.12);
      const rOuter = maxRadius * (0.24 + rng() * 0.28);
      ctx.fillStyle = `rgba(218, 240, 255, ${(0.18 + rng() * 0.26).toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a0) * rInner, cy + Math.sin(a0) * rInner);
      ctx.lineTo(cx + Math.cos(a0) * rOuter, cy + Math.sin(a0) * rOuter);
      ctx.lineTo(cx + Math.cos(a1) * rOuter * 0.92, cy + Math.sin(a1) * rOuter * 0.92);
      ctx.lineTo(cx + Math.cos(a1) * rInner, cy + Math.sin(a1) * rInner);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Concentric spiderweb rings linking adjacent radial fractures
  for (let ring = 1; ring <= ringCount; ring++) {
    const ringFrac = (ring / (ringCount + 0.5)) * (0.75 + rng() * 0.14);
    for (let i = 0; i < rayCount; i++) {
      if (ring > 2 && rng() < (shattered ? 0.12 : 0.26)) continue;
      const next = (i + 1) % rayCount;
      const r0 = Math.min(rayLengths[i], maxRadius * ringFrac * (0.86 + rng() * 0.26));
      const r1 = Math.min(rayLengths[next], maxRadius * ringFrac * (0.86 + rng() * 0.26));
      const x0 = cx + Math.cos(rayAngles[i]) * r0;
      const y0 = cy + Math.sin(rayAngles[i]) * r0;
      const x1 = cx + Math.cos(rayAngles[next]) * r1;
      const y1 = cy + Math.sin(rayAngles[next]) * r1;

      ctx.strokeStyle = 'rgba(10, 18, 28, 0.72)';
      ctx.lineWidth = shattered ? 2.1 : 1.7;
      ctx.beginPath();
      ctx.moveTo(x0 + 0.7, y0 + 0.7);
      ctx.lineTo(x1 + 0.7, y1 + 0.7);
      ctx.stroke();

      ctx.strokeStyle = shattered ? 'rgba(232, 248, 255, 0.92)' : 'rgba(216, 240, 255, 0.84)';
      ctx.lineWidth = shattered ? 1.25 : 1.0;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
  }

  // Jagged branching radial crack rays
  for (let i = 0; i < rayCount; i++) {
    const angle = rayAngles[i];
    const len = rayLengths[i];
    const segs = 5;
    const pts: Array<[number, number]> = [[cx, cy]];
    for (let s = 1; s <= segs; s++) {
      const f = s / segs;
      const wobble = (rng() - 0.5) * 0.14;
      pts.push([
        cx + Math.cos(angle + wobble) * len * f,
        cy + Math.sin(angle + wobble) * len * f,
      ]);
    }

    ctx.strokeStyle = 'rgba(8, 16, 26, 0.82)';
    ctx.lineWidth = shattered ? 2.8 : 2.3;
    ctx.beginPath();
    ctx.moveTo(pts[0][0] + 0.8, pts[0][1] + 0.8);
    for (let s = 1; s < pts.length; s++) ctx.lineTo(pts[s][0] + 0.8, pts[s][1] + 0.8);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(236, 250, 255, 0.96)';
    ctx.lineWidth = shattered ? 1.55 : 1.25;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let s = 1; s < pts.length; s++) ctx.lineTo(pts[s][0], pts[s][1]);
    ctx.stroke();

    // Secondary fork split off longer rays
    if (rng() < (shattered ? 0.65 : 0.38)) {
      const branchIdx = 2 + Math.floor(rng() * 2);
      const [bx, by] = pts[branchIdx];
      const forkAng = angle + (rng() < 0.5 ? 1 : -1) * (0.28 + rng() * 0.35);
      const forkLen = len * (0.25 + rng() * 0.25);
      ctx.strokeStyle = 'rgba(220, 244, 255, 0.86)';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(forkAng) * forkLen, by + Math.sin(forkAng) * forkLen);
      ctx.stroke();
    }
  }

  // Dark chipped impact bullseye center
  ctx.fillStyle = shattered ? 'rgba(10, 14, 20, 0.92)' : 'rgba(220, 244, 255, 0.95)';
  ctx.beginPath();
  ctx.arc(cx, cy, shattered ? 5.2 : 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(240, 252, 255, 0.95)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

function createWindshieldTexture(tier: TruckDamageTier): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const rng = createSeededRng(4201 + tier * 613);

    // Glossy dark tinted windshield sky gradient
    const glassGrad = ctx.createLinearGradient(0, 0, 0, size);
    glassGrad.addColorStop(0.0, '#2a4762');
    glassGrad.addColorStop(0.42, '#1d3246');
    glassGrad.addColorStop(1.0, '#12202e');
    ctx.fillStyle = glassGrad;
    ctx.fillRect(0, 0, size, size);

    // Crisp diagonal glass reflection sheen bands
    ctx.fillStyle = tier >= 3 ? 'rgba(180, 215, 240, 0.08)' : 'rgba(195, 232, 255, 0.16)';
    ctx.beginPath();
    ctx.moveTo(28, 0);
    ctx.lineTo(74, 0);
    ctx.lineTo(18, size);
    ctx.lineTo(-10, size);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(154, 0);
    ctx.lineTo(182, 0);
    ctx.lineTo(126, size);
    ctx.lineTo(98, size);
    ctx.closePath();
    ctx.fill();

    // Tier 1+: Road dust film & wiper-blade arc + lower mud specks
    if (tier >= 1) {
      const dustAlpha = tier === 1 ? 0.2 : tier === 2 ? 0.34 : 0.48;
      ctx.fillStyle = `rgba(112, 92, 68, ${dustAlpha.toFixed(2)})`;
      ctx.fillRect(0, 0, size, size);

      // Wiper-cleared arcs (cleaner dark glass sweep inside wiper paths)
      ctx.save();
      ctx.strokeStyle = 'rgba(22, 38, 54, 0.55)';
      ctx.lineWidth = 44;
      ctx.beginPath();
      ctx.arc(size * 0.3, size * 1.04, size * 0.58, Math.PI * 1.14, Math.PI * 1.82);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(size * 0.74, size * 1.04, size * 0.56, Math.PI * 1.16, Math.PI * 1.84);
      ctx.stroke();
      ctx.restore();

      // Lower corner mud specks
      const specks = tier === 1 ? 20 : tier === 2 ? 34 : 52;
      for (let i = 0; i < specks; i++) {
        const sx = rng() * size;
        const sy = size * (0.62 + rng() * 0.38);
        const sr = 1.8 + rng() * (tier === 1 ? 4.5 : 7.5);
        drawMudBlotch(ctx, sx, sy, sr, rng, 'rgba(78, 56, 34, 0.62)');
      }
    }

    // Tier 2: Procedurally drawn spiderweb cracked glass
    if (tier === 2) {
      drawSpiderwebCrack(ctx, size * 0.33, size * 0.56, 78, 12, 4, rng, false);
      drawSpiderwebCrack(ctx, size * 0.76, size * 0.4, 42, 8, 2, rng, false);
    }

    // Tier 3: Dense multi-impact shattered glass + soot grime along edges
    if (tier >= 3) {
      const sootGrad = ctx.createLinearGradient(0, size * 0.55, 0, size);
      sootGrad.addColorStop(0.0, 'rgba(18, 18, 20, 0.0)');
      sootGrad.addColorStop(1.0, 'rgba(14, 14, 16, 0.72)');
      ctx.fillStyle = sootGrad;
      ctx.fillRect(0, size * 0.55, size, size * 0.45);

      drawSpiderwebCrack(ctx, size * 0.3, size * 0.54, 108, 15, 6, rng, true);
      drawSpiderwebCrack(ctx, size * 0.72, size * 0.44, 92, 13, 5, rng, true);
      drawSpiderwebCrack(ctx, size * 0.52, size * 0.76, 68, 10, 4, rng, true);
    }

    // Rubber windshield gasket frame border
    ctx.strokeStyle = '#0d131a';
    ctx.lineWidth = 10;
    ctx.strokeRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function createHopperInnerTexture(tier: TruckDamageTier): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    const rng = createSeededRng(8831 + tier * 1093);

    // 1. Clean industrial brushed grey steel base coat
    const steelGrad = ctx.createLinearGradient(0, 0, 0, size);
    steelGrad.addColorStop(0.0, '#6d7784');
    steelGrad.addColorStop(0.52, '#5a6470');
    steelGrad.addColorStop(1.0, '#47505b');
    ctx.fillStyle = steelGrad;
    ctx.fillRect(0, 0, size, size);

    // Fine directional brushed-steel grain
    for (let i = 0; i < 140; i++) {
      const gx = rng() * size;
      const gy = rng() * size;
      const gw = 12 + rng() * 44;
      ctx.fillStyle =
        rng() < 0.5 ? 'rgba(226, 236, 248, 0.055)' : 'rgba(20, 26, 34, 0.065)';
      ctx.fillRect(gx, gy, gw, 1.2);
    }

    // 2. Parallel industrial drainage / stiffener ribs
    const ribXs = [24, 56, 88, 120, 152, 184, 216, 244];
    for (let i = 0; i < ribXs.length; i++) {
      const rx = ribXs[i];
      ctx.fillStyle = 'rgba(22, 27, 34, 0.24)';
      ctx.fillRect(rx - 2, 0, 3, size);
      ctx.fillStyle = 'rgba(210, 222, 236, 0.16)';
      ctx.fillRect(rx + 1, 0, 2, size);
    }

    // Welded plate seams with subtle weld-bead texture
    const weldXs = [86, 170];
    const weldYs = [66, 190];
    const seamDarkAlpha = tier === 0 ? 0.34 : 0.46;

    for (let i = 0; i < weldXs.length; i++) {
      const wx = weldXs[i];
      ctx.strokeStyle = `rgba(18, 22, 28, ${seamDarkAlpha.toFixed(2)})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(wx, 0);
      ctx.lineTo(wx, size);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(196, 208, 220, 0.24)';
      ctx.lineWidth = 1.2;
      for (let y = 4; y < size; y += 9) {
        ctx.beginPath();
        ctx.arc(wx + 0.5, y, 2.2, -0.7, 0.7);
        ctx.stroke();
      }
    }

    for (let i = 0; i < weldYs.length; i++) {
      const wy = weldYs[i];
      ctx.strokeStyle = `rgba(18, 22, 28, ${seamDarkAlpha.toFixed(2)})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(0, wy);
      ctx.lineTo(size, wy);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(196, 208, 220, 0.22)';
      ctx.lineWidth = 1.2;
      for (let x = 4; x < size; x += 9) {
        ctx.beginPath();
        ctx.arc(x, wy + 0.5, 2.2, 0.8, 2.3);
        ctx.stroke();
      }
    }

    // Subtle drainage slots & weld bolts near lower floor-wall seam
    for (let x = 18; x < size; x += 38) {
      ctx.fillStyle = 'rgba(20, 24, 30, 0.42)';
      ctx.fillRect(x, size - 15, 14, 4);
      ctx.fillStyle = 'rgba(195, 208, 222, 0.22)';
      ctx.fillRect(x, size - 11, 14, 1.2);
    }

    // Light operational wear scuffs (subtle on Tier 0 so freshly-washed steel stays crisp)
    const wearBands = tier === 0 ? 7 : 10;
    for (let i = 0; i < wearBands; i++) {
      const x0 = rng() * (size * 0.78);
      const y0 = 18 + rng() * (size - 36);
      const len = 18 + rng() * 44;
      const dy = (rng() - 0.5) * 14;
      ctx.strokeStyle =
        rng() < 0.6 ? 'rgba(208, 220, 232, 0.16)' : 'rgba(30, 36, 44, 0.18)';
      ctx.lineWidth = 1.2 + rng() * 2.2;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + len, y0 + dy);
      ctx.stroke();
    }

    // 3. Tier 1+: Mud/grime stains, brownish-green bin-juice puddles/streaks along seams & silver drag scrapes
    if (tier >= 1) {
      // Lower floor-junction grime & damp sludge gradient
      const grimeHeight = tier === 1 ? 0.36 : tier === 2 ? 0.54 : 0.74;
      const grimeTop = size * (1 - grimeHeight);
      const grimeGrad = ctx.createLinearGradient(0, grimeTop, 0, size);
      grimeGrad.addColorStop(0.0, 'rgba(62, 52, 28, 0.0)');
      grimeGrad.addColorStop(
        0.5,
        `rgba(62, 52, 26, ${(tier === 1 ? 0.26 : tier === 2 ? 0.44 : 0.64).toFixed(2)})`,
      );
      grimeGrad.addColorStop(
        1.0,
        `rgba(42, 36, 18, ${(tier === 1 ? 0.56 : tier === 2 ? 0.76 : 0.92).toFixed(2)})`,
      );
      ctx.fillStyle = grimeGrad;
      ctx.fillRect(0, grimeTop, size, size - grimeTop);

      // Brownish-green bin-juice puddles & seepage along welded seams & ribs
      const juicePuddles = tier === 1 ? 10 : tier === 2 ? 18 : 26;
      for (let i = 0; i < juicePuddles; i++) {
        const anchorToSeam = i < Math.ceil(juicePuddles * 0.65);
        const px = anchorToSeam
          ? weldXs[i % weldXs.length] + (rng() - 0.5) * 28
          : rng() * size;
        const py = anchorToSeam
          ? (i % 2 === 0 ? weldYs[i % weldYs.length] : size * (0.58 + rng() * 0.38)) +
            (rng() - 0.5) * 20
          : size * (0.25 + rng() * 0.72);
        const pr = 9 + rng() * (tier === 1 ? 14 : tier === 2 ? 20 : 26);

        const juiceGrad = ctx.createRadialGradient(px, py, pr * 0.12, px, py, pr);
        const juiceAlpha = tier === 1 ? 0.44 : tier === 2 ? 0.58 : 0.72;
        juiceGrad.addColorStop(0.0, `rgba(68, 76, 24, ${juiceAlpha.toFixed(2)})`);
        juiceGrad.addColorStop(0.58, `rgba(88, 92, 32, ${(juiceAlpha * 0.72).toFixed(2)})`);
        juiceGrad.addColorStop(0.86, `rgba(52, 46, 20, ${(juiceAlpha * 0.55).toFixed(2)})`);
        juiceGrad.addColorStop(1.0, 'rgba(52, 46, 20, 0.0)');
        ctx.fillStyle = juiceGrad;
        ctx.beginPath();
        ctx.ellipse(px, py, pr * (0.8 + rng() * 0.55), pr * (0.55 + rng() * 0.5), rng() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }

      // Bin-juice runoff & drip streaks down ribs and seams
      const dripCount = tier === 1 ? 16 : tier === 2 ? 28 : 42;
      for (let i = 0; i < dripCount; i++) {
        const dx = i < 8 ? ribXs[i % ribXs.length] + (rng() - 0.5) * 5 : rng() * size;
        const dy0 = size * (tier === 1 ? 0.35 + rng() * 0.45 : 0.12 + rng() * 0.62);
        const dLen = 22 + rng() * (34 + tier * 18);
        ctx.strokeStyle =
          rng() < 0.55
            ? `rgba(76, 84, 28, ${(0.28 + tier * 0.11).toFixed(2)})`
            : `rgba(54, 44, 22, ${(0.3 + tier * 0.11).toFixed(2)})`;
        ctx.lineWidth = 1.6 + rng() * (tier === 1 ? 2.6 : 4.2);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(dx, dy0);
        ctx.lineTo(dx + (rng() - 0.5) * 5, Math.min(size, dy0 + dLen));
        ctx.stroke();
      }

      // Organic mud & grime blotches
      const mudCount = tier === 1 ? 26 : tier === 2 ? 54 : 84;
      for (let i = 0; i < mudCount; i++) {
        const bias = Math.pow(rng(), tier === 1 ? 0.58 : tier === 2 ? 0.78 : 0.92);
        const mx = rng() * size;
        const my = size * (1 - (1 - bias) * (0.48 + tier * 0.17));
        const mr = 2.6 + rng() * (tier === 1 ? 7.5 : tier === 2 ? 12 : 15);
        const col =
          rng() < 0.42
            ? `rgba(70, 50, 26, ${(0.42 + rng() * 0.34).toFixed(2)})`
            : rng() < 0.76
              ? `rgba(82, 78, 32, ${(0.38 + rng() * 0.32).toFixed(2)})`
              : `rgba(42, 34, 18, ${(0.48 + rng() * 0.36).toFixed(2)})`;
        drawMudBlotch(ctx, mx, my, mr, rng, col);
      }

      // Metallic silver drag scrapes from wheelie bins & rubbish
      const dragScrapes = tier === 1 ? 9 : 14;
      for (let i = 0; i < dragScrapes; i++) {
        const x0 = rng() * (size * 0.68);
        const y0 = size * (0.18 + rng() * 0.74);
        const dx = 28 + rng() * 76;
        const dy = (rng() - 0.5) * 28;
        drawBareMetalScratch(
          ctx,
          x0,
          y0,
          Math.min(size - 4, x0 + dx),
          THREE.MathUtils.clamp(y0 + dy, 6, size - 6),
          1.1 + rng() * 1.0,
          rng,
          false,
        );
      }
    }

    // 4. Tier 2+: Heavy caked mud, dark sludge streaks, prominent rusted corners, gouged scratches & upper-wall splatters
    if (tier >= 2) {
      // Heavy upper-wall & compactor-paddle flung grime splatters
      const highSplats = tier === 2 ? 32 : 52;
      for (let i = 0; i < highSplats; i++) {
        const sx = rng() * size;
        const sy = size * (0.04 + rng() * 0.52);
        const sr = 2.0 + rng() * (tier === 2 ? 8.5 : 12.5);
        const col =
          rng() < 0.5
            ? `rgba(56, 42, 22, ${(0.48 + rng() * 0.36).toFixed(2)})`
            : `rgba(68, 72, 28, ${(0.44 + rng() * 0.34).toFixed(2)})`;
        drawMudBlotch(ctx, sx, sy, sr, rng, col);
      }

      // Dark thick sludge streaks across ribs & lower corners
      const sludgeStreaks = tier === 2 ? 14 : 24;
      for (let i = 0; i < sludgeStreaks; i++) {
        const sx = rng() * size;
        const sy = size * (0.2 + rng() * 0.72);
        const len = 24 + rng() * 64;
        const ang = Math.PI * 0.5 + (rng() - 0.5) * 0.65;
        ctx.strokeStyle =
          rng() < 0.6
            ? `rgba(28, 24, 16, ${(tier === 2 ? 0.5 : 0.7).toFixed(2)})`
            : `rgba(52, 48, 20, ${(tier === 2 ? 0.48 : 0.66).toFixed(2)})`;
        ctx.lineWidth = 3.0 + rng() * 4.8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(
          THREE.MathUtils.clamp(sx + Math.cos(ang) * len, 2, size - 2),
          THREE.MathUtils.clamp(sy + Math.sin(ang) * len, 2, size - 2),
        );
        ctx.stroke();
      }

      // Prominent rusted corner patches (all 4 corners + seam traps)
      const cornerRust: Array<[number, number, number]> = [
        [20, 22, tier === 2 ? 26 : 38],
        [size - 20, 24, tier === 2 ? 24 : 36],
        [24, size - 20, tier === 2 ? 32 : 44],
        [size - 22, size - 18, tier === 2 ? 30 : 44],
      ];
      for (let i = 0; i < cornerRust.length; i++) {
        const [rx, ry, rr] = cornerRust[i];
        drawRustPatch(ctx, rx, ry, rr, rng, tier === 2 ? 0.88 : 1.0);
      }

      const seamRustCount = tier === 2 ? 8 : 16;
      for (let i = 0; i < seamRustCount; i++) {
        const rx = i < 5 ? weldXs[i % weldXs.length] + (rng() - 0.5) * 18 : rng() * size;
        const ry = i < 5 ? weldYs[i % weldYs.length] + (rng() - 0.5) * 24 : size * (0.2 + rng() * 0.76);
        const rr = 12 + rng() * (tier === 2 ? 16 : 26);
        drawRustPatch(ctx, rx, ry, rr, rng, tier === 2 ? 0.82 : 1.0);
      }

      // Deep gouged bare-metal scratches with rust rims
      const deepGouges = tier === 2 ? 10 : 16;
      for (let i = 0; i < deepGouges; i++) {
        const x0 = rng() * (size * 0.62);
        const y0 = size * (0.1 + rng() * 0.78);
        const dx = 44 + rng() * 94;
        const dy = (rng() - 0.5) * 48;
        drawBareMetalScratch(
          ctx,
          x0,
          y0,
          Math.min(size - 4, x0 + dx),
          THREE.MathUtils.clamp(y0 + dy, 6, size - 6),
          tier === 2 ? 1.8 + rng() * 1.5 : 2.5 + rng() * 2.1,
          rng,
          true,
        );
      }
    }

    // 5. Tier 3: Thick encrusted sludge, deep rust blooms, scorched soot smudges & heavy scraped metal scars
    if (tier >= 3) {
      // Overall filthy encrusted grime film
      ctx.fillStyle = 'rgba(34, 28, 18, 0.24)';
      ctx.fillRect(0, 0, size, size);

      // Scorched soot smudges across hopper interior
      const sootCenters: Array<[number, number, number]> = [
        [size * 0.22, size * 0.76, 76],
        [size * 0.78, size * 0.68, 72],
        [size * 0.5, size * 0.34, 68],
        [size * 0.5, size * 0.92, 86],
      ];
      for (let i = 0; i < sootCenters.length; i++) {
        const [sx, sy, sr] = sootCenters[i];
        const sootGrad = ctx.createRadialGradient(sx, sy, sr * 0.08, sx, sy, sr);
        sootGrad.addColorStop(0.0, 'rgba(14, 15, 16, 0.82)');
        sootGrad.addColorStop(0.45, 'rgba(40, 24, 14, 0.52)');
        sootGrad.addColorStop(0.8, 'rgba(64, 34, 16, 0.22)');
        sootGrad.addColorStop(1.0, 'rgba(18, 16, 14, 0.0)');
        ctx.fillStyle = sootGrad;
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();
      }

      // Heavy scraped metal scars (jagged exposed steel gouges)
      for (let i = 0; i < 8; i++) {
        const cx = 22 + rng() * (size - 44);
        const cy = 22 + rng() * (size - 44);
        const w = 20 + rng() * 38;
        const h = 4.5 + rng() * 10;
        const ang = (rng() - 0.5) * 1.1;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        ctx.fillStyle = 'rgba(24, 18, 14, 0.84)';
        ctx.fillRect(-w * 0.54, -h * 0.6, w * 1.08, h * 1.2);
        ctx.fillStyle = 'rgba(178, 192, 206, 0.9)';
        ctx.fillRect(-w * 0.46, -h * 0.34, w * 0.92, h * 0.68);
        ctx.strokeStyle = 'rgba(244, 250, 255, 0.88)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(-w * 0.42, 0);
        ctx.lineTo(w * 0.42, 0);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function getDamageTextureSet(tier: TruckDamageTier): TruckDamageTextureSet | null {
  const cached = damageTextureCache[tier];
  if (cached) return cached;
  if (typeof document === 'undefined') return null;

  const built: TruckDamageTextureSet = {
    lime: createPaintPanelTexture('lime', tier),
    white: createPaintPanelTexture('white', tier),
    orange: createPaintPanelTexture('orange', tier),
    windshield: createWindshieldTexture(tier),
    hopperInner: createHopperInnerTexture(tier),
  };
  damageTextureCache[tier] = built;
  return built;
}

export function getTruckDamageTier(hpRatio: number): TruckDamageTier {
  const ratio = Number.isFinite(hpRatio) ? THREE.MathUtils.clamp(hpRatio, 0, 1) : 1;
  if (ratio >= 0.8) return 0;
  if (ratio >= 0.55) return 1;
  if (ratio >= 0.25) return 2;
  return 3;
}

function applyMaterialTextureTier(
  mat: THREE.MeshStandardMaterial,
  baseHex: number,
  baseRoughness: number,
  tier: TruckDamageTier,
  tex: THREE.CanvasTexture | null,
  roughnessDeltaPerTier: number,
): void {
  const prevHadMap = mat.map !== null;
  const nextHasMap = tex !== null;
  mat.map = tex;

  if (nextHasMap) {
    mat.color.setHex(0xffffff);
  } else {
    // Headless fallback: subtly darken & weather flat colors without requiring DOM Canvas
    mat.color.setHex(baseHex).multiplyScalar(FALLBACK_TIER_TINT[tier]);
  }
  mat.roughness = THREE.MathUtils.clamp(baseRoughness + tier * roughnessDeltaPerTier, 0.08, 0.96);

  if (prevHadMap !== nextHasMap) {
    mat.needsUpdate = true;
  }
}

export function updateTruckVisualDamage(rig: TruckVisualRig, hpRatio: number): void {
  const state = truckDamageStateMap.get(rig);
  if (!state) return;

  const tier = getTruckDamageTier(hpRatio);
  if (state.currentTier === tier) return;
  state.currentTier = tier;

  const texSet = getDamageTextureSet(tier);

  applyMaterialTextureTier(
    state.councilLimeMat,
    BASE_PAINT_HEX.lime,
    0.45,
    tier,
    texSet ? texSet.lime : null,
    0.11,
  );
  applyMaterialTextureTier(
    state.cabWhiteMat,
    BASE_PAINT_HEX.white,
    0.45,
    tier,
    texSet ? texSet.white : null,
    0.11,
  );
  applyMaterialTextureTier(
    state.safetyOrangeMat,
    BASE_PAINT_HEX.orange,
    0.45,
    tier,
    texSet ? texSet.orange : null,
    0.11,
  );
  applyMaterialTextureTier(
    state.windshieldMat,
    BASE_PAINT_HEX.windshield,
    0.12,
    tier,
    texSet ? texSet.windshield : null,
    0.12,
  );
  applyMaterialTextureTier(
    state.hopperInnerMat,
    BASE_PAINT_HEX.hopperInner,
    0.62,
    tier,
    texSet ? texSet.hopperInner : null,
    0.09,
  );
  state.hopperInnerMat.metalness = THREE.MathUtils.clamp(0.34 - tier * 0.06, 0.12, 0.4);

  // Cleaner upgraded 3D damage overlays: hidden on Tier 0/1 so procedural mud & scratches shine
  state.damageStage1.visible = tier >= 2;
  state.damageStage2.visible = tier >= 3;

  // Subtle physical mesh deformation at heavy damage, cleanly restored to straight on Depot repair (Tier 0)
  if (tier === 0 || tier === 1) {
    state.frontBumperGroup.position.set(0, 0.72, -3.14);
    state.frontBumperGroup.rotation.set(0, 0, 0);
    state.exhaustGroup.rotation.set(0, 0, 0);
    state.droopMirrorGroup.rotation.set(0, 0, 0);
  } else if (tier === 2) {
    state.frontBumperGroup.position.set(0.01, 0.71, -3.13);
    state.frontBumperGroup.rotation.set(0.015, 0.02, -0.028);
    state.exhaustGroup.rotation.set(0.025, 0, -0.045);
    state.droopMirrorGroup.rotation.set(0, 0, 0);
  } else {
    // Tier 3: crooked front bumper, tilted exhaust stack, drooping right side mirror
    state.frontBumperGroup.position.set(0.03, 0.66, -3.09);
    state.frontBumperGroup.rotation.set(0.065, 0.055, -0.095);
    state.exhaustGroup.rotation.set(0.09, 0.04, -0.15);
    state.droopMirrorGroup.rotation.set(0.14, 0.12, -0.28);
  }
}

function getContactShadowTexture(): THREE.CanvasTexture | null {
  if (cachedContactShadowTex) return cachedContactShadowTex;
  if (typeof document === 'undefined') return null;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size * 0.5;
    const grad = ctx.createRadialGradient(half, half, size * 0.12, half, half, half);
    grad.addColorStop(0.0, 'rgba(6, 10, 18, 0.96)');
    grad.addColorStop(0.45, 'rgba(8, 12, 22, 0.74)');
    grad.addColorStop(0.78, 'rgba(10, 14, 24, 0.24)');
    grad.addColorStop(1.0, 'rgba(10, 14, 24, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  cachedContactShadowTex = tex;
  return tex;
}

function makeFlatMat(
  color: number,
  options: {
    roughness?: number;
    metalness?: number;
    emissive?: number;
    emissiveIntensity?: number;
    transparent?: boolean;
    opacity?: number;
    vertexColors?: boolean;
  } = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: options.roughness ?? 0.65,
    metalness: options.metalness ?? 0.1,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
    vertexColors: options.vertexColors ?? false,
  });
}

function addShadows(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

function createWheel(
  tyreMat: THREE.MeshStandardMaterial,
  lugMat: THREE.MeshStandardMaterial,
  rimMat: THREE.MeshStandardMaterial,
  hubMat: THREE.MeshStandardMaterial,
  sideSign: -1 | 1,
): THREE.Group {
  const wheelGroup = new THREE.Group();
  const radius = 0.52;
  const width = 0.38;

  // Main chunky low-poly tyre cylinder oriented along X axis
  const tyreGeo = new THREE.CylinderGeometry(radius * 0.96, radius * 0.96, width, 14);
  tyreGeo.rotateZ(Math.PI / 2);
  const tyre = new THREE.Mesh(tyreGeo, tyreMat);
  wheelGroup.add(tyre);

  // Chunky tread lugs around circumference for playful low-poly silhouette
  const lugCount = 10;
  const lugGeo = new THREE.BoxGeometry(width * 0.92, 0.08, 0.12);
  for (let i = 0; i < lugCount; i++) {
    const angle = (i / lugCount) * Math.PI * 2;
    const lug = new THREE.Mesh(lugGeo, lugMat);
    lug.position.set(0, Math.cos(angle) * (radius - 0.02), Math.sin(angle) * (radius - 0.02));
    lug.rotation.x = angle;
    wheelGroup.add(lug);
  }

  // Rim dish
  const rimGeo = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.03, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, rimMat);
  wheelGroup.add(rim);

  // Outer hubcap & bolt ring on outward-facing side
  const hubGeo = new THREE.CylinderGeometry(radius * 0.26, radius * 0.3, 0.09, 8);
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, hubMat);
  hub.position.x = sideSign * (width * 0.5 + 0.02);
  wheelGroup.add(hub);

  const boltGeo = new THREE.BoxGeometry(0.05, 0.05, 0.05);
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * Math.PI * 2;
    const bolt = new THREE.Mesh(boltGeo, tyreMat);
    bolt.position.set(
      sideSign * (width * 0.5 + 0.02),
      Math.cos(angle) * (radius * 0.4),
      Math.sin(angle) * (radius * 0.4),
    );
    wheelGroup.add(bolt);
  }

  addShadows(wheelGroup);
  mergeStaticChildren(wheelGroup, { castShadow: true, receiveShadow: false });
  return wheelGroup;
}

function createHopperFillMesh(): THREE.Mesh {
  // Build a cohesive, lumpy compacted garbage bale whose base sits at local y = 0 and peak at y ~ 1.32.
  // Only shown when rubbish has actually been compacted (compactedFloor > 2%); loose uncompacted rubbish
  // is rendered purely by genuine 3D physics objects inside the hopper!
  const width = 1.82;
  const length = 3.24;
  const maxHeight = 1.32;
  const segX = 7;
  const segY = 3;
  const segZ = 11;

  const baseGeo = new THREE.BoxGeometry(width, maxHeight, length, segX, segY, segZ);
  baseGeo.translate(0, maxHeight * 0.5, 0);

  const nonIndexed = baseGeo.toNonIndexed();
  baseGeo.dispose();

  const pos = nonIndexed.getAttribute('position');
  const v = new THREE.Vector3();

  // Organic rounded garbage-bale lumps (no flat geometric grid look)
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const nx = v.x / (width * 0.5);
    const nz = v.z / (length * 0.5);
    const ny = v.y / maxHeight;

    if (ny > 0.02) {
      const edgeTaper = Math.max(0.32, 1 - 0.38 * (nx * nx * 0.68 + nz * nz * 0.45));
      const lump =
        Math.sin(v.x * 2.6 + v.z * 1.9) * 0.14 +
        Math.cos(v.z * 3.1 - v.x * 2.2) * 0.11 +
        Math.sin(v.x * 5.2 - v.z * 4.4) * 0.05;
      v.y = Math.max(0.06, v.y * edgeTaper + lump * ny);
      v.x *= 1 - ny * 0.06;
      v.z *= 1 - ny * 0.04;
    }
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  // Cohesive earthy/industrial compressed garbage bale tones (clustered smoothly — no rainbow checkerboard!)
  const balePalette = [
    new THREE.Color(0x272d36), // dark black bin-bag plastic
    new THREE.Color(0x323a44), // charcoal plastic sack
    new THREE.Color(0x465b38), // muted compressed garden waste
    new THREE.Color(0x7c6244), // damp crushed kraft cardboard
    new THREE.Color(0x3d4652), // compressed dark slate wrap
    new THREE.Color(0x5b6b49), // olive composted scraps
  ];

  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    // Low-frequency spatial clustering so adjacent faces form coherent compressed bags/boxes
    const clusterWave =
      0.5 +
      0.28 * Math.sin(cx * 2.1 + cz * 1.45 + cy * 1.8) +
      0.22 * Math.cos(cz * 2.35 - cx * 1.7);
    const idx = Math.min(
      balePalette.length - 1,
      Math.max(0, Math.floor(clusterWave * balePalette.length))
    );
    const col = balePalette[idx];
    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = col.r;
      colors[(i + k) * 3 + 1] = col.g;
      colors[(i + k) * 3 + 2] = col.b;
    }
  }

  nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  nonIndexed.computeVertexNormals();

  const fillMat = makeFlatMat(0xffffff, {
    roughness: 0.9,
    metalness: 0.04,
    vertexColors: true,
  });

  const mesh = new THREE.Mesh(nonIndexed, fillMat);
  mesh.name = 'HopperFillMesh';
  mesh.position.set(0, 1.02, 1.15);
  mesh.scale.set(1, 0.01, 1);
  mesh.visible = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

export function createTruckModel(): TruckVisualRig {
  const root = new THREE.Group();
  root.name = 'BinTruckRoot';

  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'TruckBodyGroup';
  root.add(bodyGroup);

  // --- Shared Stylized Palette ---
  const councilLimeMat = makeFlatMat(0xc4e028, { roughness: 0.45, metalness: 0.08 });
  const cabWhiteMat = makeFlatMat(0xf4f6f0, { roughness: 0.45, metalness: 0.05 });
  const safetyOrangeMat = makeFlatMat(0xff6b1a, { roughness: 0.45, metalness: 0.08 });
  const hazardYellowMat = makeFlatMat(0xffd020, { roughness: 0.45, metalness: 0.05 });
  const chassisDarkMat = makeFlatMat(0x2a2f36, { roughness: 0.78, metalness: 0.2 });
  const hopperInnerMat = makeFlatMat(BASE_PAINT_HEX.hopperInner, { roughness: 0.62, metalness: 0.34 });
  const steelMat = makeFlatMat(0x6c7682, { roughness: 0.55, metalness: 0.45 });
  const chromeMat = makeFlatMat(0xdde4ec, { roughness: 0.22, metalness: 0.78 });
  const windshieldMat = makeFlatMat(0x1a2c3d, { roughness: 0.12, metalness: 0.35 });
  const indicatorMat = makeFlatMat(0xff941a, {
    roughness: 0.3,
    emissive: 0xff7700,
    emissiveIntensity: 0.35,
  });
  const tyreMat = makeFlatMat(0x222529, { roughness: 0.9, metalness: 0.05 });
  const lugMat = makeFlatMat(0x181a1d, { roughness: 0.92, metalness: 0.05 });
  const rimMat = makeFlatMat(0xe6ecf2, { roughness: 0.35, metalness: 0.45 });
  const hubMat = makeFlatMat(0xff6b1a, { roughness: 0.4, metalness: 0.2 });

  const brakeLightMats: THREE.MeshStandardMaterial[] = [];
  const reverseLightMats: THREE.MeshStandardMaterial[] = [];
  const headlightMats: THREE.MeshStandardMaterial[] = [];
  const headlightSpots: THREE.SpotLight[] = [];

  // =========================================================
  // 1. CHASSIS FRAME, BUMPERS & SIDE EQUIPMENT
  // =========================================================
  const chassisFrame = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.24, 6.05), chassisDarkMat);
  chassisFrame.position.set(0, 0.82, 0.0);
  bodyGroup.add(chassisFrame);

  // Side chassis skirts & mudguard steps
  for (const side of [-1, 1] as const) {
    // Mid-side fuel tank (-X) / hydraulic tank (+X)
    const tankWidth = 0.36;
    const tank = new THREE.Mesh(
      new THREE.BoxGeometry(tankWidth, 0.42, 1.35),
      side === -1 ? steelMat : safetyOrangeMat,
    );
    tank.position.set(side * 0.96, 0.72, -0.2);
    bodyGroup.add(tank);

    // Front wheel arch eyebrow
    const frontArch = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 1.24), chassisDarkMat);
    frontArch.position.set(side * 1.13, 1.15, -2.05);
    bodyGroup.add(frontArch);

    // Rear mudguard over rear wheels
    const rearArch = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 1.32), chassisDarkMat);
    rearArch.position.set(side * 1.14, 1.15, 1.75);
    bodyGroup.add(rearArch);

    // Mudflaps behind rear wheels
    const mudflap = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 0.05), chassisDarkMat);
    mudflap.position.set(side * 1.14, 0.65, 2.38);
    bodyGroup.add(mudflap);

    // Cab entry step
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 0.64), chromeMat);
    step.position.set(side * 1.14, 0.62, -2.05);
    bodyGroup.add(step);
  }

  // Front Bumper Assembly (z ~ -3.14) — kept as deformable group for heavy-damage crooked tilt
  const frontBumperGroup = new THREE.Group();
  frontBumperGroup.name = 'FrontBumperGroup';
  frontBumperGroup.position.set(0, 0.72, -3.14);
  bodyGroup.add(frontBumperGroup);

  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.36, 0.32), chassisDarkMat);
  frontBumperGroup.add(frontBumper);

  for (const side of [-1, 1] as const) {
    const bumperCorner = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.36), safetyOrangeMat);
    bumperCorner.position.set(side * 1.06, 0, 0);
    frontBumperGroup.add(bumperCorner);

    // Front tow hooks
    const towHook = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.16), hazardYellowMat);
    towHook.position.set(side * 0.58, -0.1, -0.18);
    frontBumperGroup.add(towHook);
  }

  // Rear Hazard-Stripe Bumper (z ~ +3.2)
  const rearBumperBase = new THREE.Mesh(new THREE.BoxGeometry(2.38, 0.34, 0.28), chassisDarkMat);
  rearBumperBase.position.set(0, 0.72, 3.16);
  bodyGroup.add(rearBumperBase);

  // Alternating hazard stripes on rear bumper face
  const stripeCount = 8;
  const stripeW = 2.24 / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const stripeMat = i % 2 === 0 ? hazardYellowMat : chassisDarkMat;
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(stripeW * 0.92, 0.22, 0.06), stripeMat);
    stripe.position.set(-1.12 + stripeW * (i + 0.5), 0.72, 3.3);
    bodyGroup.add(stripe);
  }

  // Rear Brake Lights & Reverse Lights
  for (const side of [-1, 1] as const) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.24, 0.1), chassisDarkMat);
    housing.position.set(side * 0.84, 1.02, 3.16);
    bodyGroup.add(housing);

    const brakeMat = makeFlatMat(0xcc1818, {
      roughness: 0.25,
      emissive: 0xff1a1a,
      emissiveIntensity: 0.25,
    });
    brakeLightMats.push(brakeMat);
    const brakeLens = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.16, 0.07), brakeMat);
    brakeLens.position.set(side * 0.94, 1.02, 3.21);
    bodyGroup.add(brakeLens);

    const revMat = makeFlatMat(0xedf4ff, {
      roughness: 0.2,
      emissive: 0xffffff,
      emissiveIntensity: 0.05,
    });
    reverseLightMats.push(revMat);
    const revLens = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.07), revMat);
    revLens.position.set(side * 0.69, 1.02, 3.21);
    bodyGroup.add(revLens);
  }

  // =========================================================
  // 2. CHUNKY CAB (z ~ -3.1 to -1.0)
  // =========================================================
  // Lower cab body (bright council lime-yellow)
  const cabLower = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.98, 2.08), councilLimeMat);
  cabLower.position.set(0, 1.38, -2.06);
  bodyGroup.add(cabLower);

  // Safety orange beltline stripe around lower cab
  const cabStripe = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.16, 2.1), safetyOrangeMat);
  cabStripe.position.set(0, 1.76, -2.06);
  bodyGroup.add(cabStripe);

  // Upper cab greenhouse (white council roof & pillars)
  const cabUpper = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.88, 1.88), cabWhiteMat);
  cabUpper.position.set(0, 2.28, -2.0);
  bodyGroup.add(cabUpper);

  // Slightly raised roof cap + orange sun visor over windshield
  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.14, 1.66), cabWhiteMat);
  roofCap.position.set(0, 2.78, -1.96);
  bodyGroup.add(roofCap);

  const sunVisor = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.14, 0.34), safetyOrangeMat);
  sunVisor.position.set(0, 2.66, -3.02);
  sunVisor.rotation.x = 0.24;
  bodyGroup.add(sunVisor);

  // Wraparound glossy dark windshield (front + side corner panes + door glass)
  const windshieldFront = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.66, 0.12), windshieldMat);
  windshieldFront.position.set(0, 2.26, -2.93);
  windshieldFront.rotation.x = -0.06;
  bodyGroup.add(windshieldFront);

  let droopMirrorGroup!: THREE.Group;

  for (const side of [-1, 1] as const) {
    // Side door window
    const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.62, 1.24), windshieldMat);
    sideWin.position.set(side * 1.07, 2.26, -2.14);
    bodyGroup.add(sideWin);

    // Door handle
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.22), chromeMat);
    handle.position.set(side * 1.15, 1.56, -1.66);
    bodyGroup.add(handle);

    // Side mirrors on stalks (pivoted at cab mount so Tier-3 damage can droop right mirror cleanly)
    const mirrorGroup = new THREE.Group();
    mirrorGroup.name = side === 1 ? 'RightSideMirrorGroup' : 'LeftSideMirrorGroup';
    mirrorGroup.position.set(side * 1.06, 2.23, -2.74);

    const stalkTop = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.04), chromeMat);
    stalkTop.position.set(side * 0.14, 0.25, 0);
    mirrorGroup.add(stalkTop);

    const stalkBot = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.04), chromeMat);
    stalkBot.position.set(side * 0.14, -0.25, 0);
    mirrorGroup.add(stalkBot);

    const mirrorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.52, 0.22), chassisDarkMat);
    mirrorHousing.position.set(side * 0.28, 0, -0.02);
    mirrorGroup.add(mirrorHousing);

    const mirrorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.44, 0.16), chromeMat);
    mirrorGlass.position.set(side * 0.28, 0, 0.08);
    mirrorGroup.add(mirrorGlass);

    bodyGroup.add(mirrorGroup);
    if (side === 1) {
      droopMirrorGroup = mirrorGroup;
    }
  }

  // Front Grille, Badge, Headlights & Indicators
  const grilleRecess = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.5, 0.08), chassisDarkMat);
  grilleRecess.position.set(0, 1.28, -3.11);
  bodyGroup.add(grilleRecess);

  for (let i = 0; i < 3; i++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.06, 0.1), chromeMat);
    slat.position.set(0, 1.14 + i * 0.14, -3.13);
    bodyGroup.add(slat);
  }

  // Council badge emblem on front nose
  const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.06, 6), safetyOrangeMat);
  badge.rotation.x = Math.PI / 2;
  badge.position.set(0, 1.62, -3.12);
  bodyGroup.add(badge);

  for (const side of [-1, 1] as const) {
    const headlightMat = makeFlatMat(0xfff7d6, {
      roughness: 0.2,
      metalness: 0.1,
      emissive: 0xffe999,
      emissiveIntensity: 0.25,
    });
    headlightMats.push(headlightMat);

    const headlight = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.22, 0.1), headlightMat);
    headlight.position.set(side * 0.84, 1.18, -3.11);
    bodyGroup.add(headlight);

    // Real SpotLight beam mounted at front headlight pointing forward-and-down along -Z
    const spotTarget = new THREE.Object3D();
    spotTarget.name = side < 0 ? 'HeadlightTargetL' : 'HeadlightTargetR';
    spotTarget.position.set(side * 0.85, 0.0, -18);
    bodyGroup.add(spotTarget);

    const spot = new THREE.SpotLight(0xfff4d2, 0, 55, Math.PI / 5.5, 0.55, 0.65);
    spot.name = side < 0 ? 'HeadlightSpotL' : 'HeadlightSpotR';
    spot.position.set(side * 0.84, 1.18, -3.18);
    spot.target = spotTarget;
    spot.castShadow = false;
    spot.visible = false;
    bodyGroup.add(spot);
    headlightSpots.push(spot);

    const indicator = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.1), indicatorMat);
    indicator.position.set(side * 1.07, 1.18, -3.1);
    bodyGroup.add(indicator);
  }

  // Chrome Vertical Exhaust Stack behind cab (driver side +X) — pivoted at base for Tier-3 tilt
  const exhaustBaseX = 1.06;
  const exhaustBaseZ = -0.94;
  const exhaustGroup = new THREE.Group();
  exhaustGroup.name = 'ExhaustStackGroup';
  exhaustGroup.position.set(exhaustBaseX, 1.05, exhaustBaseZ);
  bodyGroup.add(exhaustGroup);

  const exhaustPipe = new THREE.Mesh(
    new THREE.CylinderGeometry(0.075, 0.085, 2.15, 8),
    chromeMat,
  );
  exhaustPipe.position.set(0, 0.99, 0);
  exhaustGroup.add(exhaustPipe);

  const heatShield = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.95, 8), steelMat);
  heatShield.position.set(0, 0.8, 0);
  exhaustGroup.add(heatShield);

  const exhaustTip = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.24, 8), chromeMat);
  exhaustTip.position.set(0, 2.09, 0.04);
  exhaustTip.rotation.x = 0.42;
  exhaustGroup.add(exhaustTip);

  const exhaustLocal = new THREE.Vector3(exhaustBaseX, 3.22, exhaustBaseZ + 0.08);

  // Rotating Amber Roof Warning Beacon
  const beaconBase = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.1, 8), chassisDarkMat);
  beaconBase.position.set(0, 2.88, -1.96);
  bodyGroup.add(beaconBase);

  const beaconPivot = new THREE.Group();
  beaconPivot.name = 'WarningBeaconPivot';
  beaconPivot.position.set(0, 2.98, -1.96);
  bodyGroup.add(beaconPivot);

  const beaconReflectorMat = makeFlatMat(0xffaa00, {
    roughness: 0.2,
    emissive: 0xff8800,
    emissiveIntensity: 2.2,
  });
  const beaconBar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.24), beaconReflectorMat);
  beaconPivot.add(beaconBar);

  const beaconDomeMat = makeFlatMat(0xff9900, {
    roughness: 0.18,
    metalness: 0.05,
    emissive: 0xff6600,
    emissiveIntensity: 0.75,
    transparent: true,
    opacity: 0.78,
  });
  const beaconDome = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.22, 8), beaconDomeMat);
  beaconDome.position.y = 0.03;
  beaconPivot.add(beaconDome);

  // =========================================================
  // 3. OPEN-TOP REAR HOPPER (z ~ -0.8 to +3.1)
  // =========================================================
  const scaleGeometryUVs = (
    geo: THREE.BufferGeometry,
    repeatU: number,
    repeatV: number,
  ): void => {
    const uv = geo.getAttribute('uv');
    if (!uv) return;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * repeatU, uv.getY(i) * repeatV);
    }
    uv.needsUpdate = true;
  };

  const hopperInnerLinerMeshes: THREE.Mesh[] = [];

  const hopperFloorGeo = new THREE.BoxGeometry(2.32, 0.16, 3.92);
  // Tile floor along length (v = 0..2 with MirroredRepeatWrapping) for crisp ~1:1 non-stretched steel texels
  scaleGeometryUVs(hopperFloorGeo, 1, 2);
  const hopperFloor = new THREE.Mesh(hopperFloorGeo, hopperInnerMat);
  hopperFloor.position.set(0, 0.94, 1.14);
  bodyGroup.add(hopperFloor);

  // Left & Right Thick Side Walls with structural ribs + weathered steel inner wall liners
  for (const side of [-1, 1] as const) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.72, 3.92), councilLimeMat);
    wall.position.set(side * 1.06, 1.86, 1.14);
    bodyGroup.add(wall);

    // Inner steel hopper wall liner (3.50m x 1.66m, tiled 2x horizontally for crisp ~1:1 non-stretched UVs)
    const sideLinerGeo = new THREE.PlaneGeometry(3.5, 1.66);
    scaleGeometryUVs(sideLinerGeo, 2, 1);
    const sideLiner = new THREE.Mesh(sideLinerGeo, hopperInnerMat);
    sideLiner.position.set(side * 0.942, 1.85, 1.14);
    sideLiner.rotation.y = side === -1 ? Math.PI / 2 : -Math.PI / 2;
    bodyGroup.add(sideLiner);
    hopperInnerLinerMeshes.push(sideLiner);

    // Orange top rail lip
    const topLip = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 3.96), safetyOrangeMat);
    topLip.position.set(side * 1.06, 2.74, 1.14);
    bodyGroup.add(topLip);

    // Side white panel stripe
    const sideStripe = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 3.6), cabWhiteMat);
    sideStripe.position.set(side * 1.17, 1.82, 1.16);
    bodyGroup.add(sideStripe);

    // Structural vertical exterior ribs
    for (let r = 0; r < 5; r++) {
      const ribZ = -0.45 + r * 0.82;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.09, 1.66, 0.14), councilLimeMat);
      rib.position.set(side * 1.18, 1.86, ribZ);
      bodyGroup.add(rib);
    }

    // Interior guide rail for compactor paddle
    const guideRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 3.45), steelMat);
    guideRail.position.set(side * 0.92, 1.48, 1.1);
    bodyGroup.add(guideRail);
  }

  // Front Hopper Bulkhead Wall (z ~ -0.72) + inner weathered steel bulkhead liner
  const frontWall = new THREE.Mesh(new THREE.BoxGeometry(2.26, 1.78, 0.22), councilLimeMat);
  frontWall.position.set(0, 1.88, -0.72);
  bodyGroup.add(frontWall);

  const frontInnerLiner = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.7), hopperInnerMat);
  frontInnerLiner.position.set(0, 1.87, -0.602);
  bodyGroup.add(frontInnerLiner);
  hopperInnerLinerMeshes.push(frontInnerLiner);

  const frontSplashLip = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.18, 0.36), safetyOrangeMat);
  frontSplashLip.position.set(0, 2.8, -0.68);
  frontSplashLip.rotation.x = 0.25;
  bodyGroup.add(frontSplashLip);

  // Rear Tailgate Wall (slightly lower so player can see the colorful trash mound from behind) + inner steel liner
  const rearWall = new THREE.Mesh(new THREE.BoxGeometry(2.26, 1.48, 0.22), councilLimeMat);
  rearWall.position.set(0, 1.74, 3.0);
  bodyGroup.add(rearWall);

  const rearInnerLiner = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.44), hopperInnerMat);
  rearInnerLiner.position.set(0, 1.74, 2.882);
  rearInnerLiner.rotation.y = Math.PI;
  bodyGroup.add(rearInnerLiner);
  hopperInnerLinerMeshes.push(rearInnerLiner);

  const rearTopLip = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.14, 0.26), safetyOrangeMat);
  rearTopLip.position.set(0, 2.5, 3.0);
  bodyGroup.add(rearTopLip);

  // Heavy Mounting Plate on -X Left Kerbside for Hydraulic Arm
  const armBracket = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.68, 0.86), chassisDarkMat);
  armBracket.position.set(-1.15, 1.25, -0.35);
  bodyGroup.add(armBracket);

  const armMount = new THREE.Group();
  armMount.name = 'HydraulicArmMount';
  armMount.position.set(-1.18, 1.25, -0.35);
  bodyGroup.add(armMount);

  // Compactor Paddle inside hopper (moves along Z inside [-0.35 .. +2.1])
  const compactorPaddle = new THREE.Group();
  compactorPaddle.name = 'CompactorPaddle';
  compactorPaddle.position.set(0, 1.56, -0.35);
  bodyGroup.add(compactorPaddle);

  const paddleBlade = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.06, 0.16), hopperInnerMat);
  paddleBlade.rotation.x = -0.24;
  compactorPaddle.add(paddleBlade);

  const paddleTopTrim = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.08, 0.18), safetyOrangeMat);
  paddleTopTrim.position.set(0, 0.515, -0.126);
  paddleTopTrim.rotation.x = -0.24;
  compactorPaddle.add(paddleTopTrim);

  const paddleScraper = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.18, 0.2), steelMat);
  paddleScraper.position.set(0, -0.46, 0.12);
  compactorPaddle.add(paddleScraper);

  // Side slide shoes riding on the interior guide rails
  for (const side of [-1, 1] as const) {
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.24, 0.42), chassisDarkMat);
    shoe.position.set(side * 0.88, -0.08, -0.04);
    compactorPaddle.add(shoe);

    // Hydraulic push piston bar extending slightly rearward toward bulkhead
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.55, 8), chromeMat);
    piston.rotation.x = Math.PI / 2;
    piston.position.set(side * 0.48, -0.06, -0.28);
    compactorPaddle.add(piston);
  }

  // Colorful Low-Poly Hopper Fill Mound
  const hopperFillMesh = createHopperFillMesh();
  bodyGroup.add(hopperFillMesh);

  // Drop point in bodyGroup local space above the open hopper
  const hopperDropLocal = new THREE.Vector3(0, 2.95, 0.95);

  // Enable shadows across all solid body parts
  addShadows(bodyGroup);
  // Inner hopper liner planes sit flush inside outer shadow-casting walls; keep receiveShadow without self-shadow acne
  for (let i = 0; i < hopperInnerLinerMeshes.length; i++) {
    hopperInnerLinerMeshes[i].castShadow = false;
    hopperInnerLinerMeshes[i].receiveShadow = true;
  }

  // Twin Turbo Boost Exhaust Flames (outer blazing orange cone + bright cyan inner core)
  // Added after addShadows so flame cones never cast solid shadows.
  const boostFlameMeshes: THREE.Mesh[] = [];

  const outerFlameGeo = new THREE.ConeGeometry(0.19, 1.05, 6);
  outerFlameGeo.translate(0, 0.525, 0);
  const outerFlameMat = makeFlatMat(0xff6b00, {
    roughness: 0.2,
    metalness: 0.0,
    emissive: 0xff5500,
    emissiveIntensity: 2.6,
    transparent: true,
    opacity: 0.86,
  });
  outerFlameMat.depthWrite = false;
  const outerFlame = new THREE.Mesh(outerFlameGeo, outerFlameMat);
  outerFlame.name = 'BoostFlameOuter';
  outerFlame.position.copy(exhaustLocal);
  outerFlame.visible = false;
  outerFlame.castShadow = false;
  outerFlame.receiveShadow = false;
  bodyGroup.add(outerFlame);

  const innerFlameGeo = new THREE.ConeGeometry(0.105, 0.68, 6);
  innerFlameGeo.translate(0, 0.34, 0);
  const innerFlameMat = makeFlatMat(0x55ffff, {
    roughness: 0.15,
    metalness: 0.0,
    emissive: 0x00eeff,
    emissiveIntensity: 3.4,
    transparent: true,
    opacity: 0.94,
  });
  innerFlameMat.depthWrite = false;
  const innerFlame = new THREE.Mesh(innerFlameGeo, innerFlameMat);
  innerFlame.name = 'BoostFlameInner';
  innerFlame.position.copy(exhaustLocal);
  innerFlame.visible = false;
  innerFlame.castShadow = false;
  innerFlame.receiveShadow = false;
  bodyGroup.add(innerFlame);

  boostFlameMeshes.push(outerFlame, innerFlame);

  // =========================================================
  // 3A. RETRACTABLE INDUSTRIAL WOOD CHIPPER ATTACHMENT (UNLOCKABLE)
  // =========================================================
  const woodChipperGroup = new THREE.Group();
  woodChipperGroup.name = 'WoodChipperGroup';
  woodChipperGroup.visible = false;
  bodyGroup.add(woodChipperGroup);

  const chipperBladeMat = makeFlatMat(0x94a3b8, { roughness: 0.32, metalness: 0.78 });
  const chipperShaftMat = makeFlatMat(0x3b424d, { roughness: 0.5, metalness: 0.65 });

  const buildChipperDrum = (sideSign: -1 | 1): THREE.Group => {
    const drum = new THREE.Group();
    drum.name = sideSign < 0 ? 'ChipperLeftDrum' : 'ChipperRightDrum';
    // Tucked discreetly inside inner hopper wall (x = ±0.96, scale.x compressed & hidden when OFF!)
    // Inner hopper wall is at ~±0.95, outer wall at ±1.18 -> compact radius 0.195 stays strictly inside!
    drum.position.set(sideSign * 0.96, 1.65, 1.3);
    drum.scale.set(0.05, 1, 1);
    drum.visible = false;

    // Heavy steel main shaft (length 2.02m along local Z)
    const shaftGeo = new THREE.CylinderGeometry(0.095, 0.095, 2.02, 8);
    shaftGeo.rotateX(Math.PI / 2);
    const shaft = new THREE.Mesh(shaftGeo, chipperShaftMat);
    drum.add(shaft);

    // 8 alternating chunky serrated steel saw discs with angled shredder teeth (compact radius 0.195)
    const discCount = 8;
    const discGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.05, 8);
    discGeo.rotateX(Math.PI / 2);
    const toothGeo = new THREE.BoxGeometry(0.085, 0.095, 0.055);
    for (let d = 0; d < discCount; d++) {
      const zOff = -0.82 + (d / (discCount - 1)) * 1.64;
      const baseAngle = d * (Math.PI / 8) + (sideSign > 0 ? Math.PI / 16 : 0);

      const disc = new THREE.Mesh(discGeo, chipperBladeMat);
      disc.position.set(0, 0, zOff);
      disc.rotation.z = baseAngle;
      drum.add(disc);

      for (let t = 0; t < 4; t++) {
        const a = baseAngle + (t * Math.PI) / 2;
        const tooth = new THREE.Mesh(toothGeo, chipperBladeMat);
        tooth.position.set(Math.cos(a) * 0.185, Math.sin(a) * 0.185, zOff);
        tooth.rotation.z = a + sideSign * 0.35;
        drum.add(tooth);
      }
    }

    // Hazard-yellow mounting end-caps on front & rear bearings
    const capGeo = new THREE.CylinderGeometry(0.135, 0.135, 0.08, 8);
    capGeo.rotateX(Math.PI / 2);
    for (const endZ of [-0.99, 0.99]) {
      const cap = new THREE.Mesh(capGeo, hazardYellowMat);
      cap.position.set(0, 0, endZ);
      drum.add(cap);
    }

    mergeStaticChildren(drum, { castShadow: false, receiveShadow: true });
    return drum;
  };

  const chipperLeftDrum = buildChipperDrum(-1);
  const chipperRightDrum = buildChipperDrum(1);
  woodChipperGroup.add(chipperLeftDrum, chipperRightDrum);

  // Rear Chipper Discharge Chute & Deflector Hood bolted onto rear hopper tailgate (z ~ 3.2, y ~ 2.05)
  const chipperChuteGroup = new THREE.Group();
  chipperChuteGroup.name = 'ChipperDischargeChute';

  // Heavy dark-steel tailgate mounting flange
  const chuteFlange = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.68, 0.14), chassisDarkMat);
  chuteFlange.position.set(0, 2.05, 3.12);
  chipperChuteGroup.add(chuteFlange);

  // Safety-orange main discharge chute duct angled slightly upward/rearward
  const chuteDuct = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.52, 0.58), safetyOrangeMat);
  chuteDuct.position.set(0, 2.16, 3.36);
  chuteDuct.rotation.x = -0.22;
  chipperChuteGroup.add(chuteDuct);

  // Dark steel inner discharge mouth opening
  const chuteMouth = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.38, 0.12), chassisDarkMat);
  chuteMouth.position.set(0, 2.22, 3.63);
  chuteMouth.rotation.x = -0.22;
  chipperChuteGroup.add(chuteMouth);

  // Angled top deflector hood & hazard-yellow warning lip overhanging the mouth
  const deflectorHood = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.1, 0.48), safetyOrangeMat);
  deflectorHood.position.set(0, 2.52, 3.68);
  deflectorHood.rotation.x = 0.34;
  chipperChuteGroup.add(deflectorHood);

  const hoodHazardStrip = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.07, 0.12), hazardYellowMat);
  hoodHazardStrip.position.set(0, 2.45, 3.9);
  hoodHazardStrip.rotation.x = 0.34;
  chipperChuteGroup.add(hoodHazardStrip);

  // Side reinforcement gussets & sleek recessed inner-wall shutter slots (strictly inside hopper walls!)
  for (const side of [-1, 1] as const) {
    const gusset = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.44, 0.46), chassisDarkMat);
    gusset.position.set(side * 0.4, 2.12, 3.34);
    gusset.rotation.x = -0.22;
    chipperChuteGroup.add(gusset);

    // Recessed inner-wall steel slot pocket where blades tuck cleanly out of sight
    const slotHousing = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 2.14), chassisDarkMat);
    slotHousing.position.set(side * 0.96, 1.65, 1.3);
    chipperChuteGroup.add(slotHousing);

    const railCap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 2.16), hazardYellowMat);
    railCap.position.set(side * 0.95, 1.9, 1.3);
    chipperChuteGroup.add(railCap);
  }

  mergeStaticChildren(chipperChuteGroup, { castShadow: false, receiveShadow: true });
  woodChipperGroup.add(chipperChuteGroup);

  const proceduralPaintMats = new Set<THREE.Material>([
    councilLimeMat,
    cabWhiteMat,
    safetyOrangeMat,
    windshieldMat,
    hopperInnerMat,
  ]);

  // Merge static sub-meshes of compactorPaddle into minimal draw calls while preserving
  // procedurally textured hopperInnerMat & safetyOrangeMat meshes
  mergeStaticChildren(compactorPaddle, {
    castShadow: false,
    receiveShadow: true,
    skip: (obj) =>
      obj instanceof THREE.Mesh &&
      !Array.isArray(obj.material) &&
      proceduralPaintMats.has(obj.material),
  });

  // Merge static solid body parts while keeping dynamic subtrees, animated light lenses,
  // physically deformable damage parts, and procedurally textured paint/windshield/hopper meshes intact
  const dynamicSkipObjects = new Set<THREE.Object3D>([
    armMount,
    compactorPaddle,
    hopperFillMesh,
    beaconPivot,
    woodChipperGroup,
    frontBumperGroup,
    exhaustGroup,
    droopMirrorGroup,
    ...boostFlameMeshes,
  ]);
  for (let i = 0; i < headlightSpots.length; i++) {
    dynamicSkipObjects.add(headlightSpots[i]);
    if (headlightSpots[i].target) {
      dynamicSkipObjects.add(headlightSpots[i].target);
    }
  }
  const dynamicLightMats = new Set<THREE.Material>([
    ...reverseLightMats,
    ...brakeLightMats,
    ...headlightMats,
  ]);

  mergeStaticChildren(bodyGroup, {
    castShadow: true,
    receiveShadow: true,
    skip: (obj) => {
      if (dynamicSkipObjects.has(obj)) return true;
      if (
        obj instanceof THREE.Mesh &&
        !Array.isArray(obj.material) &&
        (dynamicLightMats.has(obj.material) || proceduralPaintMats.has(obj.material))
      ) {
        return true;
      }
      return false;
    },
  });

  // =========================================================
  // 3B. UPGRADED 3D DAMAGE HARDWARE OVERLAYS (BENT TRIM, SNAPPED GRILLE, BUCKLED PLATES)
  // =========================================================
  const damageSmokeAnchor = new THREE.Object3D();
  damageSmokeAnchor.name = 'TruckDamageSmokeAnchor';
  damageSmokeAnchor.position.set(0, 1.45, -2.55);
  bodyGroup.add(damageSmokeAnchor);

  const scuffCharcoalMat = makeFlatMat(0x23272e, { roughness: 0.92, metalness: 0.14 });
  const scrapeMetalMat = makeFlatMat(0x8894a2, { roughness: 0.42, metalness: 0.72 });
  const scorchBlackMat = makeFlatMat(0x14161a, { roughness: 0.96, metalness: 0.08 });
  const rustedBracketMat = makeFlatMat(0x703418, { roughness: 0.88, metalness: 0.32 });

  const addDamagePatch = (
    parent: THREE.Group,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    rot: [number, number, number] = [0, 0, 0],
  ): void => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.rotation.set(rot[0], rot[1], rot[2]);
    m.castShadow = false;
    m.receiveShadow = false;
    parent.add(m);
  };

  // Stage 1 (Tier 2, HP < 55%): sleek bent bare-metal bumper lip, rocker scrape guards & buckled tailgate edge
  const damageStage1 = new THREE.Group();
  damageStage1.name = 'TruckDamageStage1';
  damageStage1.visible = false;

  addDamagePatch(damageStage1, new THREE.BoxGeometry(0.62, 0.08, 0.05), scrapeMetalMat, [-0.58, 0.88, -3.28], [0.08, 0.09, -0.14]);
  addDamagePatch(damageStage1, new THREE.BoxGeometry(0.46, 0.07, 0.045), rustedBracketMat, [0.54, 0.59, -3.28], [-0.06, -0.07, 0.12]);
  // Lower rocker trim bent metal strips on flanks
  for (const side of [-1, 1] as const) {
    addDamagePatch(
      damageStage1,
      new THREE.BoxGeometry(0.035, 0.08, 0.72),
      scrapeMetalMat,
      [side * 1.155, 1.02, -2.14],
      [0.09 * side, 0, 0.06 * side],
    );
    addDamagePatch(
      damageStage1,
      new THREE.BoxGeometry(0.035, 0.09, 0.56),
      rustedBracketMat,
      [side * 1.195, 1.14, 0.92],
      [-0.12 * side, 0, -0.05 * side],
    );
  }
  // Slightly bent rear bumper scuff trim visible from chase camera
  addDamagePatch(damageStage1, new THREE.BoxGeometry(0.74, 0.08, 0.045), scrapeMetalMat, [-0.46, 1.04, 3.12], [0.04, 0, 0.1]);

  mergeStaticChildren(damageStage1, { castShadow: false, receiveShadow: false });
  bodyGroup.add(damageStage1);

  // Stage 2 (Tier 3, HP < 25%): snapped crooked grille slats, popped hood seam plate & scorched nose/tailgate crumple
  const damageStage2 = new THREE.Group();
  damageStage2.name = 'TruckDamageStage2';
  damageStage2.visible = false;

  // Snapped & bent chrome/steel grille slats protruding unevenly from front nose
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.96, 0.055, 0.075), scrapeMetalMat, [-0.1, 1.32, -3.165], [0.05, 0.09, -0.24]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.78, 0.05, 0.075), scuffCharcoalMat, [0.2, 1.2, -3.17], [-0.04, -0.08, 0.31]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.52, 0.045, 0.065), rustedBracketMat, [-0.34, 1.44, -3.155], [0, 0.06, 0.38]);

  // Buckled engine-grille scorch baffle & cracked hood seam plate near smoke anchor
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.84, 0.09, 0.14), scorchBlackMat, [0.04, 1.84, -3.09], [0.22, 0.04, -0.08]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.54, 0.16, 0.05), scorchBlackMat, [0.42, 1.12, -3.13], [0, 0, 0.16]);

  // Twisted rear tailgate dent trim visible from follow camera
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.82, 0.11, 0.055), scorchBlackMat, [0.24, 2.48, 3.125], [-0.1, 0.06, -0.14]);
  addDamagePatch(damageStage2, new THREE.BoxGeometry(0.58, 0.09, 0.055), rustedBracketMat, [-0.52, 1.26, 3.135], [0, -0.05, 0.19]);

  mergeStaticChildren(damageStage2, { castShadow: false, receiveShadow: false });
  bodyGroup.add(damageStage2);

  // =========================================================
  // 4. FOUR CHUNKY WHEELS [FL, FR, RL, RR] + FRONT STEER PIVOTS
  // =========================================================
  const wheelRadius = 0.52;
  const trackHalf = 1.18;
  const frontZ = -2.05;
  const rearZ = 1.75;

  const flPivot = new THREE.Group();
  flPivot.name = 'FrontLeftSteerPivot';
  flPivot.position.set(-trackHalf, wheelRadius, frontZ);
  root.add(flPivot);

  const frPivot = new THREE.Group();
  frPivot.name = 'FrontRightSteerPivot';
  frPivot.position.set(trackHalf, wheelRadius, frontZ);
  root.add(frPivot);

  const flWheel = createWheel(tyreMat, lugMat, rimMat, hubMat, -1);
  flWheel.name = 'WheelFL';
  flPivot.add(flWheel);

  const frWheel = createWheel(tyreMat, lugMat, rimMat, hubMat, 1);
  frWheel.name = 'WheelFR';
  frPivot.add(frWheel);

  const rlWheel = createWheel(tyreMat, lugMat, rimMat, hubMat, -1);
  rlWheel.name = 'WheelRL';
  rlWheel.position.set(-trackHalf, wheelRadius, rearZ);
  root.add(rlWheel);

  const rrWheel = createWheel(tyreMat, lugMat, rimMat, hubMat, 1);
  rrWheel.name = 'WheelRR';
  rrWheel.position.set(trackHalf, wheelRadius, rearZ);
  root.add(rrWheel);

  const wheelMeshes: THREE.Object3D[] = [flWheel, frWheel, rlWheel, rrWheel];
  const frontSteerPivots: THREE.Object3D[] = [flPivot, frPivot];

  // =========================================================
  // 5. GROUNDED CONTACT BLOB SHADOW PLANE
  // =========================================================
  const contactShadowTex = getContactShadowTexture();
  const contactShadowGeo = new THREE.PlaneGeometry(3.1, 6.9);
  contactShadowGeo.rotateX(-Math.PI / 2);
  const contactShadowMat = new THREE.MeshBasicMaterial({
    color: contactShadowTex ? 0xffffff : 0x0a0e18,
    map: contactShadowTex,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const contactShadowMesh = new THREE.Mesh(contactShadowGeo, contactShadowMat);
  contactShadowMesh.name = 'TruckContactShadow';
  contactShadowMesh.position.set(0, 0.04, 0);
  contactShadowMesh.castShadow = false;
  contactShadowMesh.receiveShadow = false;
  root.add(contactShadowMesh);

  const rig: TruckVisualRig = {
    root,
    bodyGroup,
    armMount,
    hopperDropLocal,
    compactorPaddle,
    hopperFillMesh,
    wheelMeshes,
    frontSteerPivots,
    beaconPivot,
    reverseLightMats,
    brakeLightMats,
    exhaustLocal,
    boostFlameMeshes,
    headlightMats,
    headlightSpots,
    woodChipperGroup,
    chipperLeftDrum,
    chipperRightDrum,
  };

  truckDamageStateMap.set(rig, {
    currentTier: -1,
    councilLimeMat,
    cabWhiteMat,
    safetyOrangeMat,
    windshieldMat,
    hopperInnerMat,
    damageStage1,
    damageStage2,
    frontBumperGroup,
    exhaustGroup,
    droopMirrorGroup,
  });

  // Apply crisp Tier-0 procedural council paint & clean windshield immediately
  updateTruckVisualDamage(rig, 1.0);

  return rig;
}
