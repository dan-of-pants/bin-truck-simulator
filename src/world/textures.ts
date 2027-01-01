import * as THREE from 'three';

export type HouseWallStyle = 'brick' | 'weatherboard' | 'stucco' | 'timber_log';
export type RoofStyle = 'tiles' | 'corrugated' | 'shingle';

const TEX_SIZE = 256;

/**
 * Deterministic fast PRNG (Mulberry32) so procedural building & foliage textures
 * stay crisp and consistent across sessions.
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
  painter: (ctx: CanvasRenderingContext2D, size: number) => void
): HTMLCanvasElement | null {
  if (canvasCache.has(key)) {
    return canvasCache.get(key) ?? null;
  }
  const bundle = createSafeCanvas(TEX_SIZE, TEX_SIZE);
  if (!bundle) {
    canvasCache.set(key, null);
    return null;
  }
  try {
    painter(bundle.ctx, TEX_SIZE);
  } catch {
    canvasCache.set(key, null);
    return null;
  }
  canvasCache.set(key, bundle.canvas);
  return bundle.canvas;
}

function createCachedTexture(
  key: string,
  canvas: HTMLCanvasElement | null,
  repeatX: number,
  repeatY: number
): THREE.CanvasTexture | null {
  if (!canvas) return null;
  const texKey = `${key}_${repeatX.toFixed(3)}_${repeatY.toFixed(3)}`;
  const existing = textureCache.get(texKey);
  if (existing) return existing;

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

function greyHex(v: number): string {
  const c = Math.max(0, Math.min(255, Math.round(v)));
  return `rgb(${c},${c},${c})`;
}

/**
 * High-value neutral greyscale/off-white procedural wall textures designed to multiply
 * cleanly with any MeshStandardMaterial `color` tint without muddying vibrant house colors.
 */
export function getHouseWallTexture(
  style: HouseWallStyle,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture | null {
  const key = `house_wall_${style}`;
  const canvas = getOrCreateCanvas(key, (ctx, size) => {
    if (style === 'brick') {
      const rand = mulberry32(11401);
      // Light mortar bed so brick joints read crisply against tinted walls
      ctx.fillStyle = '#cfcfcf';
      ctx.fillRect(0, 0, size, size);

      const rows = 8;
      const cols = 4;
      const rowH = size / rows;
      const colW = size / cols;
      const mortar = 3;

      for (let r = 0; r < rows; r++) {
        const offsetX = (r % 2) * (colW * 0.5);
        for (let c = -1; c <= cols; c++) {
          const bx = c * colW + offsetX + mortar * 0.5;
          const by = r * rowH + mortar * 0.5;
          const bw = colW - mortar;
          const bh = rowH - mortar;

          // Subtle high-value tonal variation per brick (218..246)
          const base = 222 + Math.floor(rand() * 24);
          ctx.fillStyle = greyHex(base);
          ctx.fillRect(bx, by, bw, bh);

          // Top sunlit bevel & bottom micro-shadow inside each brick
          ctx.fillStyle = 'rgba(255,255,255,0.28)';
          ctx.fillRect(bx, by, bw, 2);
          ctx.fillStyle = 'rgba(130,130,130,0.2)';
          ctx.fillRect(bx, by + bh - 2, bw, 2);
        }
      }

      // Fine masonry surface grain
      for (let i = 0; i < 1600; i++) {
        const v = rand() > 0.5 ? 250 : 185;
        ctx.fillStyle = `rgba(${v},${v},${v},0.16)`;
        ctx.fillRect(rand() * size, rand() * size, 2, 1.5);
      }
      return;
    }

    if (style === 'weatherboard') {
      const rand = mulberry32(22703);
      ctx.fillStyle = '#eaeaea';
      ctx.fillRect(0, 0, size, size);

      const planks = 8;
      const plankH = size / planks;
      for (let p = 0; p < planks; p++) {
        const y = p * plankH;
        const tone = 226 + Math.floor(rand() * 18);
        if (typeof ctx.createLinearGradient === 'function') {
          const grad = ctx.createLinearGradient(0, y, 0, y + plankH);
          grad.addColorStop(0, greyHex(tone + 10));
          grad.addColorStop(0.76, greyHex(tone));
          grad.addColorStop(0.92, greyHex(tone - 22));
          grad.addColorStop(1, greyHex(tone - 36));
          ctx.fillStyle = grad;
        } else {
          ctx.fillStyle = greyHex(tone);
        }
        ctx.fillRect(0, y, size, plankH);

        // Crisp clapboard lip highlight & cast shadow seam
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillRect(0, y, size, 2);
        ctx.fillStyle = 'rgba(110,110,110,0.34)';
        ctx.fillRect(0, y + plankH - 2, size, 2);
      }

      // Delicate horizontal brushed wood grain
      for (let i = 0; i < 240; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const len = 18 + rand() * 44;
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(150,150,150,0.11)';
        drawWrapped(size, x, y, len, (wx, wy) => {
          ctx.fillRect(wx, wy, len, 1.2);
        });
      }
      return;
    }

    if (style === 'stucco') {
      const rand = mulberry32(33907);
      ctx.fillStyle = '#ebebeb';
      ctx.fillRect(0, 0, size, size);

      // Soft Mediterranean trowel & sponge plaster blotches
      for (let i = 0; i < 75; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const r = 10 + rand() * 24;
        ctx.fillStyle =
          rand() > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(182,182,182,0.18)';
        drawWrapped(size, x, y, r + 2, (wx, wy) => {
          ctx.beginPath();
          ctx.arc(wx, wy, r, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      // Fine rendered plaster sand grain
      for (let i = 0; i < 2400; i++) {
        const bright = rand() > 0.48;
        ctx.fillStyle = bright ? 'rgba(255,255,255,0.22)' : 'rgba(162,162,162,0.18)';
        const s = 1 + rand() * 1.4;
        ctx.fillRect(rand() * size, rand() * size, s, s);
      }
      return;
    }

    // 'timber_log': rounded horizontal chalet timber logs with grain & subtle knots
    const rand = mulberry32(44119);
    ctx.fillStyle = '#d8d8d8';
    ctx.fillRect(0, 0, size, size);

    const logs = 6;
    const logH = size / logs;
    for (let l = 0; l < logs; l++) {
      const y = l * logH;
      const base = 216 + Math.floor(rand() * 18);
      if (typeof ctx.createLinearGradient === 'function') {
        const grad = ctx.createLinearGradient(0, y, 0, y + logH);
        grad.addColorStop(0, greyHex(base - 48));
        grad.addColorStop(0.18, greyHex(base + 4));
        grad.addColorStop(0.45, greyHex(base + 22));
        grad.addColorStop(0.82, greyHex(base - 8));
        grad.addColorStop(1, greyHex(base - 52));
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = greyHex(base);
      }
      ctx.fillRect(0, y, size, logH);

      // Chinking / shadow groove between stacked round logs
      ctx.fillStyle = 'rgba(72,72,72,0.42)';
      ctx.fillRect(0, y, size, 2.5);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(0, y + 3, size, 2);

      // Subtle wood grain fibers along each log
      for (let g = 0; g < 26; g++) {
        const gx = rand() * size;
        const gy = y + 4 + rand() * (logH - 8);
        const glen = 22 + rand() * 54;
        ctx.fillStyle = rand() > 0.5 ? 'rgba(95,95,95,0.16)' : 'rgba(255,255,255,0.14)';
        drawWrapped(size, gx, gy, glen, (wx, wy) => {
          ctx.fillRect(wx, wy, glen, 1.3);
        });
      }

      // Occasional timber knot ellipse
      if (rand() > 0.35) {
        const kx = 24 + rand() * (size - 48);
        const ky = y + logH * (0.35 + rand() * 0.3);
        ctx.strokeStyle = 'rgba(90,90,90,0.32)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(kx, ky, 7 + rand() * 4, 3 + rand() * 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  });

  return createCachedTexture(key, canvas, repeatX, repeatY);
}

/**
 * High-value neutral procedural roof textures (terracotta tile courses, corrugated iron ridges,
 * or alpine timber shingles) that multiply cleanly with any roof tint.
 */
export function getRoofTexture(
  style: RoofStyle,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture | null {
  const key = `roof_${style}`;
  const canvas = getOrCreateCanvas(key, (ctx, size) => {
    if (style === 'tiles') {
      const rand = mulberry32(55213);
      ctx.fillStyle = '#dcdcdc';
      ctx.fillRect(0, 0, size, size);

      const rows = 8;
      const cols = 8;
      const rowH = size / rows;
      const colW = size / cols;

      for (let r = 0; r < rows; r++) {
        const offsetX = (r % 2) * (colW * 0.5);
        for (let c = -1; c <= cols; c++) {
          const tx = c * colW + offsetX;
          const ty = r * rowH;
          const shade = 216 + Math.floor(rand() * 26);

          if (typeof ctx.createLinearGradient === 'function') {
            const grad = ctx.createLinearGradient(tx, ty, tx + colW, ty);
            grad.addColorStop(0, greyHex(shade - 22));
            grad.addColorStop(0.35, greyHex(shade + 14));
            grad.addColorStop(0.75, greyHex(shade));
            grad.addColorStop(1, greyHex(shade - 26));
            ctx.fillStyle = grad;
          } else {
            ctx.fillStyle = greyHex(shade);
          }
          ctx.fillRect(tx, ty, colW, rowH);

          // Scalloped bottom tile overlap shadow & crisp highlight rim
          ctx.fillStyle = 'rgba(70,70,70,0.34)';
          ctx.beginPath();
          ctx.arc(tx + colW * 0.5, ty + rowH - 1, colW * 0.48, 0, Math.PI);
          ctx.fill();
          ctx.fillRect(tx, ty + rowH - 3, colW, 3);

          ctx.fillStyle = 'rgba(255,255,255,0.22)';
          ctx.fillRect(tx + 2, ty + 1, colW - 4, 2);
        }
      }
      return;
    }

    if (style === 'corrugated') {
      const rand = mulberry32(66337);
      ctx.fillStyle = '#e0e0e0';
      ctx.fillRect(0, 0, size, size);

      const ribs = 16;
      const ribW = size / ribs;
      for (let i = 0; i < ribs; i++) {
        const x = i * ribW;
        if (typeof ctx.createLinearGradient === 'function') {
          const grad = ctx.createLinearGradient(x, 0, x + ribW, 0);
          grad.addColorStop(0, '#c0c0c0');
          grad.addColorStop(0.28, '#f4f4f4');
          grad.addColorStop(0.55, '#dcdcdc');
          grad.addColorStop(0.85, '#b6b6b6');
          grad.addColorStop(1, '#c0c0c0');
          ctx.fillStyle = grad;
        } else {
          ctx.fillStyle = i % 2 === 0 ? '#ededed' : '#c6c6c6';
        }
        ctx.fillRect(x, 0, ribW, size);
      }

      // Horizontal sheet lap joints + subtle fastener rivets
      for (const seamY of [size * 0.5, size - 2]) {
        ctx.fillStyle = 'rgba(80,80,80,0.34)';
        ctx.fillRect(0, seamY, size, 2.5);
        ctx.fillStyle = 'rgba(255,255,255,0.3)';
        ctx.fillRect(0, seamY - 2, size, 1.5);
        for (let i = 0; i < ribs; i++) {
          ctx.fillStyle = 'rgba(95,95,95,0.42)';
          ctx.beginPath();
          ctx.arc(i * ribW + ribW * 0.32, seamY - 5, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Light weathered matte metal micro-speckle
      for (let i = 0; i < 650; i++) {
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.12)' : 'rgba(130,130,130,0.12)';
        ctx.fillRect(rand() * size, rand() * size, 2, 2);
      }
      return;
    }

    // 'shingle': crisp staggered alpine timber shakes/shingles
    const rand = mulberry32(77471);
    ctx.fillStyle = '#dadada';
    ctx.fillRect(0, 0, size, size);

    const rows = 8;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      let x = -(r % 2) * 18;
      while (x < size) {
        const w = 22 + Math.floor(rand() * 18);
        const shade = 208 + Math.floor(rand() * 34);
        ctx.fillStyle = greyHex(shade);
        ctx.fillRect(x, y, w - 2, rowH - 2);

        // Vertical shingle split shadow
        ctx.fillStyle = 'rgba(72,72,72,0.36)';
        ctx.fillRect(x + w - 2, y, 2, rowH);

        // Subtle vertical shake grain
        ctx.fillStyle = 'rgba(110,110,110,0.16)';
        ctx.fillRect(x + w * 0.35, y + 2, 1.4, rowH - 5);
        ctx.fillRect(x + w * 0.68, y + 3, 1.2, rowH - 6);

        x += w;
      }

      // Horizontal course shadow line & sunlit overlap edge
      ctx.fillStyle = 'rgba(68,68,68,0.38)';
      ctx.fillRect(0, y + rowH - 3, size, 3);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(0, y + 1, size, 1.5);
    }
  });

  return createCachedTexture(key, canvas, repeatX, repeatY);
}

/**
 * Clean horizontal sectional garage door with recessed panel bevels, subtle seam shading,
 * and a centered handle bar.
 */
export function getGarageDoorTexture(
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture | null {
  const key = 'garage_door';
  const canvas = getOrCreateCanvas(key, (ctx, size) => {
    ctx.fillStyle = '#ececec';
    ctx.fillRect(0, 0, size, size);

    const panels = 5;
    const panelH = size / panels;

    for (let p = 0; p < panels; p++) {
      const y = p * panelH;
      if (typeof ctx.createLinearGradient === 'function') {
        const grad = ctx.createLinearGradient(0, y, 0, y + panelH);
        grad.addColorStop(0, '#f7f7f7');
        grad.addColorStop(0.84, '#e6e6e6');
        grad.addColorStop(1, '#c8c8c8');
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = '#eaeaea';
      }
      ctx.fillRect(0, y, size, panelH);

      // Horizontal sectional hinge seam
      ctx.fillStyle = 'rgba(92,92,92,0.42)';
      ctx.fillRect(0, y + panelH - 3, size, 3);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillRect(0, y + 1, size, 2);

      // Embossed rectangular panels across each section (4 across)
      const cols = 4;
      const padX = 10;
      const padY = 8;
      const cellW = (size - padX * 2) / cols;
      for (let c = 0; c < cols; c++) {
        const rx = padX + c * cellW + 5;
        const ry = y + padY;
        const rw = cellW - 10;
        const rh = panelH - padY * 2 - 2;

        ctx.strokeStyle = 'rgba(135,135,135,0.34)';
        ctx.lineWidth = 2;
        ctx.strokeRect(rx, ry, rw, rh);

        ctx.strokeStyle = 'rgba(255,255,255,0.52)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(rx + 2, ry + 2, rw - 4, rh - 4);
      }
    }

    // Outer frame shadow border
    ctx.strokeStyle = 'rgba(110,110,110,0.35)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, size - 6, size - 6);

    // Centered matte-steel grab handle on the lower panel
    const handleW = 42;
    const handleH = 9;
    const hx = (size - handleW) * 0.5;
    const hy = size - panelH * 0.55;
    ctx.fillStyle = 'rgba(70,70,70,0.35)';
    ctx.fillRect(hx + 1, hy + 2, handleW, handleH);
    ctx.fillStyle = '#7b828c';
    ctx.fillRect(hx, hy, handleW, handleH);
    ctx.fillStyle = '#d4dae2';
    ctx.fillRect(hx + 3, hy + 1.5, handleW - 6, 2.5);
  });

  return createCachedTexture(key, canvas, repeatX, repeatY);
}

/**
 * High-value rough vertical tree bark ridges, fissures & knots designed to multiply
 * cleanly with brown, cedar, or sandy-tan tree trunk colors.
 */
export function getTreeBarkTexture(
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture | null {
  const key = 'tree_bark';
  const canvas = getOrCreateCanvas(key, (ctx, size) => {
    const rand = mulberry32(88547);
    ctx.fillStyle = '#dcdcdc';
    ctx.fillRect(0, 0, size, size);

    // Vertical rough bark ridges & furrows
    for (let i = 0; i < 68; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const w = 3 + rand() * 7;
      const h = 28 + rand() * 74;
      const light = rand() > 0.45;
      ctx.fillStyle = light ? 'rgba(252,252,252,0.28)' : 'rgba(105,105,105,0.28)';
      drawWrapped(size, x, y, Math.max(w, h), (wx, wy) => {
        ctx.fillRect(wx, wy, w, h);
      });
    }

    // Crisp dark bark fissure lines
    ctx.lineCap = 'round';
    for (let i = 0; i < 42; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const len = 24 + rand() * 68;
      const sway = (rand() - 0.5) * 8;
      ctx.strokeStyle = 'rgba(72,72,72,0.34)';
      ctx.lineWidth = 1.5 + rand() * 1.8;
      drawWrapped(size, x, y, len, (wx, wy) => {
        ctx.beginPath();
        ctx.moveTo(wx, wy);
        ctx.quadraticCurveTo(wx + sway, wy + len * 0.5, wx + sway * 0.4, wy + len);
        ctx.stroke();
      });
    }

    // Subtle organic bark knots
    for (let k = 0; k < 5; k++) {
      const kx = 18 + rand() * (size - 36);
      const ky = 18 + rand() * (size - 36);
      const rx = 5 + rand() * 4;
      const ry = 8 + rand() * 6;
      ctx.fillStyle = 'rgba(92,92,92,0.28)';
      ctx.beginPath();
      ctx.ellipse(kx, ky, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(245,245,245,0.26)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(kx, ky, rx + 2.5, ry + 2.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  });

  return createCachedTexture(key, canvas, repeatX, repeatY);
}

/**
 * High-value mottled organic leafy canopy texture that multiplies cleanly with
 * green deciduous, pine, tropical palm, or purple jacaranda foliage.
 */
export function getTreeFoliageTexture(
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture | null {
  const key = 'tree_foliage';
  const canvas = getOrCreateCanvas(key, (ctx, size) => {
    const rand = mulberry32(99613);
    ctx.fillStyle = '#dcdcdc';
    ctx.fillRect(0, 0, size, size);

    // Broad dappled shade & sunlit foliage canopy blotches
    for (let i = 0; i < 60; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 12 + rand() * 24;
      ctx.fillStyle =
        rand() > 0.48 ? 'rgba(255,255,255,0.24)' : 'rgba(135,135,135,0.22)';
      drawWrapped(size, x, y, r + 2, (wx, wy) => {
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Layered organic angled leaf ovals for rich natural canopy depth
    for (let i = 0; i < 240; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const rx = 5 + rand() * 7;
      const ry = 3 + rand() * 4;
      const angle = rand() * Math.PI;
      const v = 175 + Math.floor(rand() * 80);
      ctx.fillStyle = `rgba(${v},${v},${v},0.36)`;
      drawWrapped(size, x, y, rx + 4, (wx, wy) => {
        ctx.save();
        ctx.translate(wx, wy);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }

    // Crisp sunlit leaf highlight flecks
    for (let i = 0; i < 160; i++) {
      const x = rand() * size;
      const y = rand() * size;
      const r = 1.6 + rand() * 2.2;
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      drawWrapped(size, x, y, r + 2, (wx, wy) => {
        ctx.beginPath();
        ctx.arc(wx, wy, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  });

  return createCachedTexture(key, canvas, repeatX, repeatY);
}

/**
 * Subtle high-value architectural stucco / commercial cladding panels with clean
 * expansion joints for shops, Servo, Depot, Police HQ, Hotel, Cafe, Gym, Tavern & Civic buildings.
 */
export function getCommercialWallTexture(
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture | null {
  const key = 'commercial_wall';
  const canvas = getOrCreateCanvas(key, (ctx, size) => {
    const rand = mulberry32(10783);
    ctx.fillStyle = '#ececec';
    ctx.fillRect(0, 0, size, size);

    // Subtle tonal variation across a 2x4 grid of modern architectural cladding panels
    const cols = 2;
    const rows = 4;
    const cellW = size / cols;
    const cellH = size / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const tone = 228 + Math.floor(rand() * 16);
        ctx.fillStyle = greyHex(tone);
        ctx.fillRect(c * cellW, r * cellH, cellW, cellH);

        // Top-left bevel highlight inside each cladding panel
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        ctx.fillRect(c * cellW + 2, r * cellH + 2, cellW - 4, 2);
      }
    }

    // Fine architectural stucco/concrete micro-texture
    for (let i = 0; i < 1800; i++) {
      const bright = rand() > 0.5;
      ctx.fillStyle = bright ? 'rgba(255,255,255,0.16)' : 'rgba(155,155,155,0.14)';
      ctx.fillRect(rand() * size, rand() * size, 1.8, 1.8);
    }

    // Crisp recessed cladding panel seams
    ctx.fillStyle = 'rgba(115,115,115,0.34)';
    for (let c = 0; c < cols; c++) {
      ctx.fillRect(c * cellW, 0, 2.5, size);
    }
    for (let r = 0; r < rows; r++) {
      ctx.fillRect(0, r * cellH, size, 2.5);
    }
  });

  return createCachedTexture(key, canvas, repeatX, repeatY);
}

/**
 * Merges static child meshes inside `rootGroup` that share the exact same textured
 * `MeshStandardMaterial` (preserving UVs, normals, and shadows) so multi-part textured
 * trees/palms stay super lean on draw calls!
 */
export function mergeTexturedChildren(
  rootGroup: THREE.Object3D,
  options: {
    castShadow?: boolean;
    receiveShadow?: boolean;
    freezeMatrix?: boolean;
    skip?: (obj: THREE.Object3D) => boolean;
  } = {}
): void {
  rootGroup.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(rootGroup.matrixWorld).invert();
  const grouped = new Map<THREE.MeshStandardMaterial, THREE.Mesh[]>();

  const visit = (obj: THREE.Object3D): void => {
    if (obj !== rootGroup && options.skip && options.skip(obj)) return;
    if (obj instanceof THREE.Mesh && obj !== rootGroup && !Array.isArray(obj.material)) {
      const mat = obj.material;
      if (
        mat instanceof THREE.MeshStandardMaterial &&
        mat.map &&
        !mat.transparent &&
        mat.opacity >= 0.99 &&
        mat.side === THREE.FrontSide
      ) {
        let list = grouped.get(mat);
        if (!list) {
          list = [];
          grouped.set(mat, list);
        }
        list.push(obj);
        return;
      }
    }
    for (let i = 0; i < obj.children.length; i++) {
      visit(obj.children[i]);
    }
  };
  visit(rootGroup);

  const relMat = new THREE.Matrix4();
  const normalMat = new THREE.Matrix3();
  const vPos = new THREE.Vector3();
  const vNorm = new THREE.Vector3();

  for (const [mat, list] of grouped.entries()) {
    if (list.length <= 1) continue;

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    let anyCast = false;
    let anyReceive = false;

    for (let i = 0; i < list.length; i++) {
      const mesh = list[i];
      const srcGeo = mesh.geometry;
      const posAttr = srcGeo.getAttribute('position');
      if (!posAttr || posAttr.count === 0) continue;

      if (mesh.castShadow) anyCast = true;
      if (mesh.receiveShadow) anyReceive = true;

      relMat.multiplyMatrices(rootInv, mesh.matrixWorld);
      normalMat.getNormalMatrix(relMat);

      const geo = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo;
      const gPos = geo.getAttribute('position');
      let gNorm = geo.getAttribute('normal');
      if (!gNorm) {
        geo.computeVertexNormals();
        gNorm = geo.getAttribute('normal');
      }
      const gUv = geo.getAttribute('uv');

      for (let v = 0; v < gPos.count; v++) {
        vPos.fromBufferAttribute(gPos, v).applyMatrix4(relMat);
        positions.push(vPos.x, vPos.y, vPos.z);

        vNorm.fromBufferAttribute(gNorm, v).applyMatrix3(normalMat).normalize();
        normals.push(vNorm.x, vNorm.y, vNorm.z);

        if (gUv) {
          uvs.push(gUv.getX(v), gUv.getY(v));
        } else {
          uvs.push(0, 0);
        }
      }

      if (geo !== srcGeo) geo.dispose();
      if (mesh.parent) mesh.parent.remove(mesh);
      mesh.geometry.dispose();
    }

    if (positions.length === 0) continue;
    const mergedGeo = new THREE.BufferGeometry();
    mergedGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    mergedGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    mergedGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    mergedGeo.computeBoundingSphere();

    const mergedMesh = new THREE.Mesh(mergedGeo, mat);
    mergedMesh.castShadow = options.castShadow !== undefined ? options.castShadow : anyCast;
    mergedMesh.receiveShadow = options.receiveShadow !== undefined ? options.receiveShadow : anyReceive;
    if (options.freezeMatrix) {
      mergedMesh.updateMatrix();
      mergedMesh.matrixAutoUpdate = false;
    }
    rootGroup.add(mergedMesh);
  }
}
