import * as THREE from 'three';

/**
 * Deterministic fast PRNG (Mulberry32) so procedural textures look consistent
 * and painterly across every session.
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface CanvasBundle {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

function createSafeCanvas(width: number, height: number): CanvasBundle | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const canvas = document.createElement('canvas');
  if (!canvas || typeof canvas.getContext !== 'function') {
    return null;
  }
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }
  return { canvas, ctx };
}

/**
 * Draws a shape across periodic canvas boundaries so repeated tiling has zero visible seams.
 */
function drawWrapped(
  size: number,
  x: number,
  y: number,
  margin: number,
  drawFn: (wx: number, wy: number) => void
): void {
  const oxList = [0];
  if (x < margin) oxList.push(size);
  else if (x > size - margin) oxList.push(-size);

  const oyList = [0];
  if (y < margin) oyList.push(size);
  else if (y > size - margin) oyList.push(-size);

  for (let i = 0; i < oxList.length; i++) {
    for (let j = 0; j < oyList.length; j++) {
      drawFn(x + oxList[i], y + oyList[j]);
    }
  }
}

const canvasCache = new Map<string, HTMLCanvasElement | null>();
const textureCache = new Map<string, THREE.CanvasTexture>();

function getOrCreateCanvas(
  key: string,
  size: number,
  painter: (ctx: CanvasRenderingContext2D, size: number) => void
): HTMLCanvasElement | null {
  if (canvasCache.has(key)) {
    return canvasCache.get(key) ?? null;
  }
  const bundle = createSafeCanvas(size, size);
  if (!bundle) {
    canvasCache.set(key, null);
    return null;
  }
  try {
    painter(bundle.ctx, size);
  } catch {
    // Gracefully handle minimal/mocked 2D contexts in headless tests
    canvasCache.set(key, null);
    return null;
  }
  canvasCache.set(key, bundle.canvas);
  return bundle.canvas;
}

function createCachedTilingTexture(
  key: string,
  canvas: HTMLCanvasElement | null,
  repeatX: number,
  repeatY: number
): THREE.CanvasTexture | null {
  if (!canvas) return null;
  const texKey = `${key}_${repeatX.toFixed(3)}_${repeatY.toFixed(3)}`;
  const cached = textureCache.get(texKey);
  if (cached) return cached;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  textureCache.set(texKey, tex);
  return tex;
}

/**
 * 1. Rich deep charcoal-slate asphalt texture with fine aggregate speckle noise,
 *    subtle longitudinal dark tire-wear tracks (aligned along V), and tiny lighter pebble flecks.
 */
export function getAsphaltTexture(repeatX = 1, repeatY = 1): THREE.CanvasTexture | null {
  const canvas = getOrCreateCanvas('asphalt', 512, (ctx, size) => {
    const rand = mulberry32(41023);

    // Deep charcoal-slate asphalt base
    ctx.fillStyle = '#3e434b';
    ctx.fillRect(0, 0, size, size);

    // Soft subtle surface blotches for organic weathered variation (wrapped seamlessly)
    for (let i = 0; i < 65; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 18 + rand() * 44;
      const lighter = rand() > 0.5;
      ctx.fillStyle = lighter ? 'rgba(78, 84, 94, 0.08)' : 'rgba(34, 38, 44, 0.1)';
      drawWrapped(size, x, y, r + 2, (wx, wy) => {
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Subtle longitudinal tire-wear tracks (twin wheel paths in left & right lanes along Y/V)
    if (typeof ctx.createLinearGradient === 'function') {
      const trackCenters = [0.18, 0.34, 0.66, 0.82];
      const trackHalfW = size * 0.055;
      for (const tc of trackCenters) {
        const cx = tc * size;
        const grad = ctx.createLinearGradient(cx - trackHalfW, 0, cx + trackHalfW, 0);
        grad.addColorStop(0, 'rgba(24, 27, 32, 0)');
        grad.addColorStop(0.5, 'rgba(24, 27, 32, 0.24)');
        grad.addColorStop(1, 'rgba(24, 27, 32, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(cx - trackHalfW, 0, trackHalfW * 2, size);
      }

      // Faint sun-bleached center crown strip
      const crownGrad = ctx.createLinearGradient(size * 0.44, 0, size * 0.56, 0);
      crownGrad.addColorStop(0, 'rgba(110, 118, 128, 0)');
      crownGrad.addColorStop(0.5, 'rgba(110, 118, 128, 0.09)');
      crownGrad.addColorStop(1, 'rgba(110, 118, 128, 0)');
      ctx.fillStyle = crownGrad;
      ctx.fillRect(size * 0.44, 0, size * 0.12, size);
    }

    // Fine mineral aggregate speckle noise
    const aggregateColors = ['#32373f', '#383d45', '#464c55', '#4d535d', '#2d3138'];
    for (let i = 0; i < 8500; i++) {
      ctx.fillStyle = aggregateColors[(rand() * aggregateColors.length) | 0];
      const x = rand() * size;
      const y = rand() * size;
      const w = 1 + rand() * 2.1;
      const h = 1 + rand() * 2.1;
      ctx.fillRect(x, y, w, h);
    }

    // Subtle longitudinal micro-scuffs along driving direction
    ctx.fillStyle = 'rgba(28, 31, 37, 0.14)';
    for (let i = 0; i < 120; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const len = 14 + rand() * 34;
      drawWrapped(size, x, y, len, (wx, wy) => {
        ctx.fillRect(wx, wy, 1.5, len);
      });
    }

    // Occasional tiny lighter quartz/pebble flecks
    const pebbleColors = ['#69707a', '#7c8490', '#5e6570', '#8b929e'];
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = pebbleColors[(rand() * pebbleColors.length) | 0];
      const x = rand() * size;
      const y = rand() * size;
      const r = 0.8 + rand() * 1.1;
      ctx.fillRect(x, y, r * 1.6, r * 1.4);
    }
  });

  return createCachedTilingTexture('asphalt', canvas, repeatX, repeatY);
}

/**
 * 2. Vibrant warm suburban lawn grass with soft seamless diagonal mowed lawn stripes,
 *    painterly darker/lighter grass-blade speckles, and tiny white clover flecks.
 */
export function getLawnGrassTexture(repeatX = 1, repeatY = 1): THREE.CanvasTexture | null {
  const canvas = getOrCreateCanvas('lawn_grass', 512, (ctx, size) => {
    const rand = mulberry32(88317);

    // Rich warm base lawn green
    ctx.fillStyle = '#5cad49';
    ctx.fillRect(0, 0, size, size);

    // Seamless 45-degree mowed lawn stripes (period = 128px divides 512 cleanly -> 4 bands per tile!)
    const period = 128;
    const stripeW = 64;
    const drawDiagonalBand = (offsetX: number, width: number, fillStyle: string) => {
      ctx.fillStyle = fillStyle;
      ctx.beginPath();
      ctx.moveTo(offsetX, 0);
      ctx.lineTo(offsetX + width, 0);
      ctx.lineTo(offsetX + width - size, size);
      ctx.lineTo(offsetX - size, size);
      ctx.closePath();
      ctx.fill();
    };

    for (let k = -4; k <= 8; k++) {
      const baseX = k * period;
      // Soft feathered outer edge for gentle painterly mowing lines
      drawDiagonalBand(baseX - 8, stripeW + 16, 'rgba(102, 184, 82, 0.42)');
      // Main bright sunlit mowed stripe
      drawDiagonalBand(baseX, stripeW, '#66b852');
      // Subtle warm sunny highlight along stripe core
      drawDiagonalBand(baseX + 14, stripeW - 28, 'rgba(125, 204, 96, 0.22)');
    }

    // Soft organic turf color variation blotches
    for (let i = 0; i < 48; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 16 + rand() * 34;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(128, 208, 94, 0.1)' : 'rgba(72, 148, 56, 0.1)';
      drawWrapped(size, x, y, r + 2, (wx, wy) => {
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Delicate painterly grass-blade speckles (short angled strokes)
    const bladeColors = ['#4d9c3d', '#54a644', '#74c85c', '#82d466', '#469138'];
    for (let i = 0; i < 4200; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const len = 2.5 + rand() * 4.0;
      const lean = (rand() - 0.5) * 2.2;
      ctx.strokeStyle = bladeColors[(rand() * bladeColors.length) | 0];
      ctx.lineWidth = 1.0 + rand() * 0.7;
      drawWrapped(size, x, y, 8, (wx, wy) => {
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.lineTo(wx + lean, wy - len);
        ctx.stroke();
      });
    }

    // Tiny white & cream clover flecks dotted naturally through the turf
    for (let i = 0; i < 85; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const petals = 2 + ((rand() * 2) | 0);
      ctx.fillStyle = rand() > 0.3 ? 'rgba(248, 252, 240, 0.85)' : 'rgba(255, 248, 198, 0.82)';
      for (let p = 0; p < petals; p++) {
        const px = cx + (rand() - 0.5) * 4.5;
        const py = cy + (rand() - 0.5) * 4.5;
        const pr = 1.1 + rand() * 1.1;
        drawWrapped(size, px, py, 6, (wx, wy) => {
          ctx.beginPath();
          ctx.arc(wx, wy, pr, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    }
  });

  return createCachedTilingTexture('lawn_grass', canvas, repeatX, repeatY);
}

/**
 * 3. Warm concrete footpath / plaza texture with subtle expansion joint lines
 *    and light speckled stone grain.
 */
export function getFootpathTexture(repeatX = 1, repeatY = 1): THREE.CanvasTexture | null {
  const canvas = getOrCreateCanvas('footpath', 512, (ctx, size) => {
    const rand = mulberry32(55109);

    // Warm suburban concrete base
    ctx.fillStyle = '#cfd2c9';
    ctx.fillRect(0, 0, size, size);

    // Soft mineral concrete tonal variation (wrapped seamlessly)
    for (let i = 0; i < 55; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 20 + rand() * 48;
      ctx.fillStyle = rand() > 0.5 ? 'rgba(222, 225, 216, 0.2)' : 'rgba(176, 180, 170, 0.16)';
      drawWrapped(size, x, y, r + 2, (wx, wy) => {
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Fine speckled stone grain
    const grainColors = ['#bec2b8', '#dbded5', '#b0b4aa', '#e3e6dd', '#c3c7be'];
    for (let i = 0; i < 5200; i++) {
      ctx.fillStyle = grainColors[(rand() * grainColors.length) | 0];
      const x = rand() * size;
      const y = rand() * size;
      const s = 1 + rand() * 1.8;
      ctx.fillRect(x, y, s, s);
    }

    // Subtle concrete expansion joints (2x2 slabs per tile -> joints at 0 and 256)
    const joints = [0, size / 2];
    for (const j of joints) {
      // Vertical joint shadow + warm sunlit edge bevel
      ctx.fillStyle = 'rgba(104, 108, 100, 0.36)';
      ctx.fillRect(j, 0, 3, size);
      ctx.fillStyle = 'rgba(245, 247, 240, 0.34)';
      ctx.fillRect(j + 3, 0, 2, size);

      // Horizontal joint shadow + warm sunlit edge bevel
      ctx.fillStyle = 'rgba(104, 108, 100, 0.36)';
      ctx.fillRect(0, j, size, 3);
      ctx.fillStyle = 'rgba(245, 247, 240, 0.34)';
      ctx.fillRect(0, j + 3, size, 2);
    }
  });

  return createCachedTilingTexture('footpath', canvas, repeatX, repeatY);
}

/**
 * 4. Stylized bright sky-teal pond water with soft curved cartoon wave/ripple arcs
 *    and sunlit caustic highlights designed for smooth UV offset scrolling.
 */
export function getWaterRippleTexture(repeatX = 2.2, repeatY = 2.2): THREE.CanvasTexture | null {
  const canvas = getOrCreateCanvas('water_ripple', 512, (ctx, size) => {
    const rand = mulberry32(19477);

    // Bright sky-teal pond water base
    ctx.fillStyle = '#3cb4cc';
    ctx.fillRect(0, 0, size, size);

    // Soft underwater depth shimmer bands (wrapped)
    for (let i = 0; i < 36; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rx = 26 + rand() * 44;
      const ry = 10 + rand() * 18;
      ctx.fillStyle = rand() > 0.45 ? 'rgba(84, 208, 232, 0.24)' : 'rgba(42, 152, 180, 0.22)';
      drawWrapped(size, x, y, rx + 4, (wx, wy) => {
        ctx.beginPath();
        ctx.ellipse(wx, wy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Soft sunlit caustic highlight rings/loops (wrapped)
    ctx.lineCap = 'round';
    for (let i = 0; i < 24; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 14 + rand() * 24;
      ctx.strokeStyle = 'rgba(195, 247, 255, 0.28)';
      ctx.lineWidth = 3.2;
      drawWrapped(size, x, y, r + 6, (wx, wy) => {
        ctx.beginPath();
        ctx.ellipse(wx, wy, r * 1.35, r * 0.72, 0.2, 0, Math.PI * 2);
        ctx.stroke();
      });
    }

    // Curved cartoon wave & ripple arcs (wrapped seamlessly across borders)
    for (let i = 0; i < 44; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const span = 24 + rand() * 32;
      const arch = 6 + rand() * 8;
      const bright = rand() > 0.45;
      ctx.strokeStyle = bright ? 'rgba(235, 253, 255, 0.62)' : 'rgba(170, 240, 252, 0.45)';
      ctx.lineWidth = bright ? 3.0 : 2.2;
      drawWrapped(size, x, y, span + 8, (wx, wy) => {
        ctx.beginPath();
        ctx.moveTo(wx - span * 0.5, wy);
        ctx.quadraticCurveTo(wx, wy - arch, wx + span * 0.5, wy);
        ctx.stroke();
      });
    }

    // Crisp little sun-sparkle flecks on wave crests
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    for (let i = 0; i < 38; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1.6 + rand() * 2.2;
      drawWrapped(size, x, y, 6, (wx, wy) => {
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  });

  return createCachedTilingTexture('water_ripple', canvas, repeatX, repeatY);
}

/**
 * 5. Soft radial dark-to-transparent ellipse shadow texture (128x128)
 *    for grounding vehicles, bins, and props cleanly onto roads and lawns.
 */
export function getContactShadowTexture(): THREE.CanvasTexture | null {
  const texKey = 'contact_shadow_128';
  const cached = textureCache.get(texKey);
  if (cached) return cached;

  const canvas = getOrCreateCanvas('contact_shadow', 128, (ctx, size) => {
    ctx.clearRect(0, 0, size, size);
    const half = size / 2;

    if (typeof ctx.createRadialGradient === 'function') {
      ctx.save();
      // Slightly soft oval contact silhouette inside the 128x128 bounds
      ctx.translate(half, half);
      ctx.scale(1.0, 0.88);
      const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, half * 0.92);
      grad.addColorStop(0.0, 'rgba(12, 18, 26, 0.56)');
      grad.addColorStop(0.42, 'rgba(12, 18, 26, 0.36)');
      grad.addColorStop(0.74, 'rgba(12, 18, 26, 0.12)');
      grad.addColorStop(1.0, 'rgba(12, 18, 26, 0.0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, half * 0.92, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(12, 18, 26, 0.38)';
      ctx.fillRect(16, 20, size - 32, size - 40);
    }
  });

  if (!canvas) return null;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  textureCache.set(texKey, tex);
  return tex;
}
