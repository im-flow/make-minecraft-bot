// Every texture in OVERUNDER is painted here, in code, into one 8 x 4 atlas of 32-pixel
// tiles. Nothing is loaded from disk or the network: the atlas is an ImageData drawn a pixel
// at a time from integer hashes, then uploaded as a single texture (and reused for the HUD's
// slot icons through its PNG data URL).

import { hash3 } from './noise.js';

export const TILE = 32;
export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 4;
const W = TILE * ATLAS_COLS;
const H = TILE * ATLAS_ROWS;

const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);

function shade(color, amount) {
  return [clamp(color[0] + amount), clamp(color[1] + amount), clamp(color[2] + amount), color[3] ?? 255];
}

/** Paint one tile through `paint(x, y, rng)` returning an rgba array or null for transparent. */
function tile(pixels, index, paint) {
  const ox = (index % ATLAS_COLS) * TILE;
  const oy = Math.floor(index / ATLAS_COLS) * TILE;
  for (let y = 0; y < TILE; y += 1) {
    for (let x = 0; x < TILE; x += 1) {
      const c = paint(x, y);
      if (!c) continue;
      const o = ((oy + y) * W + (ox + x)) * 4;
      pixels[o] = clamp(c[0]);
      pixels[o + 1] = clamp(c[1]);
      pixels[o + 2] = clamp(c[2]);
      pixels[o + 3] = c[3] ?? 255;
    }
  }
}

/** A mottled base: per-pixel hash brightness around `color`. */
function mottle(color, x, y, salt, spread = 16) {
  const n = hash3(x, y, salt, 91);
  const n2 = hash3(x >> 1, y >> 1, salt, 17);
  return shade(color, (n - 0.5) * spread + (n2 - 0.5) * spread * 0.7);
}

function blob(x, y, cx, cy, rx, ry, salt) {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return dx * dx + dy * dy < 1;
}

const GRASS_TOP = [91, 160, 63];
const DIRT_C = [122, 84, 54];
const STONE_C = [133, 138, 145];
const SAND_C = [214, 198, 143];
const BARK_C = [110, 78, 46];
const LEAF_C = [49, 116, 57];

/** The ore look: stone with clustered blobs of a colour and a bright speckled core. */
function orePaint(color, salt, spots) {
  return (x, y) => {
    for (const [cx, cy, r] of spots) {
      if (blob(x, y, cx, cy, r, r * 0.85, salt)) {
        const edge = blob(x, y, cx, cy, r * 0.55, r * 0.5, salt);
        return shade(color, (hash3(x, y, salt, 3) - 0.5) * 22 + (edge ? 26 : 0));
      }
    }
    return mottle(STONE_C, x, y, salt, 18);
  };
}

const ORE_SPOTS = [
  [[9, 8, 4.2], [22, 11, 3.4], [14, 23, 3.9], [25, 24, 2.6], [6, 21, 2.2]],
  [[11, 10, 3.8], [23, 18, 4.2], [8, 25, 3.2], [20, 6, 2.4]],
];

/** Draw the atlas. Returns the canvas, the raw pixels (for the GL texture) and a data URL. */
export function buildAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(W, H);
  const pixels = image.data;

  // 0: turf top
  tile(pixels, 0, (x, y) => {
    const tuft = hash3(x >> 1, y >> 1, 5, 2) > 0.72;
    return mottle(tuft ? shade(GRASS_TOP, 14) : GRASS_TOP, x, y, 5, 20);
  });
  // 1: turf side (loam with a turf fringe on top)
  tile(pixels, 1, (x, y) => {
    const fringe = 5 + Math.floor(hash3(x, 0, 9, 2) * 5);
    if (y < fringe) return mottle(GRASS_TOP, x, y, 6, 18);
    if (y < fringe + 2) return shade(mottle(DIRT_C, x, y, 7, 16), -18);
    return mottle(DIRT_C, x, y, 7, 18);
  });
  // 2: loam
  tile(pixels, 2, (x, y) => {
    const pebble = hash3(x, y, 12, 1) > 0.9;
    return pebble ? shade(DIRT_C, -28) : mottle(DIRT_C, x, y, 12, 20);
  });
  // 3: stone
  tile(pixels, 3, (x, y) => {
    const crack = Math.abs(hash3(x >> 2, y >> 2, 15, 4) - 0.5) < 0.045;
    return crack ? shade(STONE_C, -30) : mottle(STONE_C, x, y, 15, 20);
  });
  // 4: sand
  tile(pixels, 4, (x, y) => {
    const grain = hash3(x, y, 18, 7) > 0.86;
    return grain ? shade(SAND_C, 16) : mottle(SAND_C, x, y, 18, 14);
  });
  // 5: water
  tile(pixels, 5, (x, y) => {
    const wave = Math.sin((x + y * 0.6) * 0.55) * 10 + Math.sin(y * 1.4) * 5;
    return [clamp(56 + wave), clamp(124 + wave * 0.7), clamp(198 + wave * 0.5), 205];
  });
  // 6: bark side
  tile(pixels, 6, (x, y) => {
    const streak = hash3(x, y >> 3, 21, 2) > 0.55;
    return mottle(streak ? shade(BARK_C, 16) : shade(BARK_C, -12), x, y, 21, 10);
  });
  // 7: bark rings
  tile(pixels, 7, (x, y) => {
    const d = Math.hypot(x - 16, y - 16);
    const ring = Math.sin(d * 1.5) > 0.1;
    return mottle(ring ? [158, 122, 76] : [128, 96, 58], x, y, 22, 12);
  });
  // 8: canopy
  tile(pixels, 8, (x, y) => {
    const clump = hash3(x >> 1, y >> 1, 25, 2);
    const c = clump > 0.66 ? shade(LEAF_C, 22) : clump < 0.32 ? shade(LEAF_C, -20) : LEAF_C;
    return mottle(c, x, y, 25, 14);
  });
  // 9 - 12: the metal ores; 13: gravitite
  tile(pixels, 9, orePaint([34, 34, 38], 31, ORE_SPOTS[0]));
  tile(pixels, 10, orePaint([190, 146, 104], 32, ORE_SPOTS[1]));
  tile(pixels, 11, orePaint([238, 196, 74], 33, ORE_SPOTS[0]));
  tile(pixels, 12, orePaint([92, 226, 226], 34, ORE_SPOTS[1]));
  tile(pixels, 13, (x, y) => {
    for (const [cx, cy, r] of ORE_SPOTS[0]) {
      if (blob(x, y, cx, cy, r, r, 35)) {
        const core = blob(x, y, cx, cy, r * 0.5, r * 0.5, 35);
        return core ? [205, 172, 255] : shade([162, 104, 240], (hash3(x, y, 35, 1) - 0.5) * 30);
      }
    }
    return mottle(STONE_C, x, y, 35, 16);
  });
  // 14: planks
  tile(pixels, 14, (x, y) => {
    const board = Math.floor(y / 8);
    const edge = y % 8 === 7;
    const seam = (board % 2 === 0 ? x : x + 12) % 32 === 0;
    const base = [176, 132, 82];
    if (edge) return [132, 96, 58];
    if (seam) return [140, 102, 62];
    return mottle(base, x, y, 40 + board, 14);
  });
  // 15: glowtorch
  tile(pixels, 15, (x, y) => {
    const dx = x - 16;
    const dy = y - 20;
    const d = Math.hypot(dx, dy * 0.9);
    if (d < 4.4) return [255, 246, 196];
    if (d < 7.6) return [255, 190, 82];
    if (d < 10) return [236, 128, 48];
    if (Math.abs(dx) < 2.6 && y > 22) return [110, 74, 44];
    return null;
  });
  // 16: rime
  tile(pixels, 16, (x, y) => {
    const n = hash3(x, y, 44, 1);
    const c = n > 0.82 ? [255, 255, 255] : n < 0.16 ? [198, 214, 232] : [231, 240, 250];
    return mottle(c, x, y, 44, 8);
  });

  // Item icons (17+), drawn on transparency so the HUD can show them as sprites.
  const item = (index, paint) => tile(pixels, index, paint);
  // 17: gravitite shard
  item(17, (x, y) => {
    const t = y / 31;
    const half = 4 + Math.sin(t * Math.PI) * 9;
    const cx = 16 + Math.sin(t * 2.4) * 2;
    if (Math.abs(x - cx) > half) return null;
    const edge = Math.abs(x - cx) > half - 2;
    return edge ? [140, 88, 220] : shade([205, 168, 255], (hash3(x, y, 50, 2) - 0.5) * 30);
  });
  // 18: stick
  item(18, (x, y) => {
    const d = Math.abs(x - (8 + (y / 31) * 18));
    if (d > 2) return null;
    return d > 1.2 ? [92, 62, 34] : [150, 108, 64];
  });
  // 19 - 22: picks
  const pick = (headColor, headLight) => (x, y) => {
    const handle = Math.abs(x - (10 + (y / 31) * 12)) < 1.8 && y > 10;
    if (handle) return [150, 108, 64];
    const curveY = 8 + Math.abs(x - 16) * 0.5;
    if (y > curveY - 3 && y < curveY + 2 && x > 4 && x < 28) {
      return hash3(x, y, 55, 2) > 0.6 ? headLight : headColor;
    }
    return null;
  };
  item(19, pick([150, 110, 68], [190, 148, 98]));
  item(20, pick([128, 134, 142], [168, 174, 182]));
  item(21, pick([196, 204, 214], [238, 244, 250]));
  item(22, pick([92, 216, 226], [176, 248, 250]));
  // 23: ration
  item(23, (x, y) => {
    const d = Math.hypot((x - 16) / 11, (y - 17) / 8);
    if (d > 1) return null;
    if (d > 0.82) return [122, 84, 46];
    return hash3(x >> 1, y >> 1, 57, 2) > 0.7 ? [206, 172, 108] : [174, 140, 80];
  });
  // 24: coal lump
  item(24, (x, y) => {
    if (!blob(x, y, 16, 17, 10, 9, 58)) return null;
    return hash3(x, y, 58, 1) > 0.75 ? [78, 78, 84] : [36, 36, 42];
  });
  // 25: iron flake
  item(25, (x, y) => (blob(x, y, 16, 17, 10, 9, 59) ? (hash3(x, y, 59, 1) > 0.6 ? [226, 226, 232] : [168, 172, 180]) : null));
  // 26: sunmetal flake
  item(26, (x, y) => (blob(x, y, 16, 17, 10, 9, 60) ? (hash3(x, y, 60, 1) > 0.6 ? [255, 232, 132] : [232, 178, 62]) : null));
  // 27: prism shard
  item(27, (x, y) => {
    const d = Math.abs(x - 16) / 8 + Math.abs(y - 17) / 11;
    if (d > 1) return null;
    return d > 0.7 ? [70, 190, 200] : [150, 246, 250];
  });
  // 28: sunmetal blade
  item(28, (x, y) => {
    const blade = Math.abs(x - (14 - (y / 31) * 4)) < 2.2 && y < 24;
    if (blade) return y < 10 ? [255, 240, 160] : [232, 190, 74];
    if (Math.abs(x - 20) < 2 && y > 20) return [120, 84, 48];
    return null;
  });
  // 29: shard torch (violet flame)
  tile(pixels, 29, (x, y) => {
    const dx = x - 16;
    const dy = y - 20;
    const d = Math.hypot(dx, dy * 0.9);
    if (d < 4.4) return [248, 236, 255];
    if (d < 7.6) return [196, 140, 255];
    if (d < 10) return [142, 78, 226];
    if (Math.abs(dx) < 2.6 && y > 22) return [96, 66, 124];
    return null;
  });
  // 30: gravitite pick (violet crystal head on a pale handle)
  item(30, (x, y) => {
    const handle = Math.abs(x - (10 + (y / 31) * 12)) < 1.8 && y > 10;
    if (handle) return [204, 194, 216];
    const curveY = 8 + Math.abs(x - 16) * 0.5;
    if (y > curveY - 3 && y < curveY + 2 && x > 3 && x < 29) {
      return hash3(x, y, 61, 2) > 0.55 ? [240, 222, 255] : [168, 104, 238];
    }
    return null;
  });
  // 31: gravity anchor (violet ring with a heavy down-spike)
  item(31, (x, y) => {
    const ring = Math.abs(Math.hypot(x - 16, y - 13) - 8) < 2.2;
    if (ring) return hash3(x, y, 62, 1) > 0.5 ? [226, 204, 255] : [150, 96, 224];
    const shaft = Math.abs(x - 16) < 2.6 && y > 18 && y < 29;
    if (shaft) return [122, 78, 176];
    const tip = Math.abs(x - 16) < (29 - y) * 0.9 + 0.8 && y >= 25 && y <= 29;
    if (tip) return [238, 218, 255];
    return null;
  });

  ctx.putImageData(image, 0, 0);
  return {
    canvas,
    pixels: new Uint8Array(pixels.buffer),
    width: W,
    height: H,
    url: canvas.toDataURL('image/png'),
  };
}

/** The atlas tile UV rectangle for a tile index, inset half a texel to stop mip bleeding. */
export function tileUV(index) {
  const col = index % ATLAS_COLS;
  const row = Math.floor(index / ATLAS_COLS);
  const inset = 0.4 / W;
  const u0 = (col * TILE) / W + inset;
  const u1 = ((col + 1) * TILE) / W - inset;
  const v0 = (row * TILE) / H + inset;
  const v1 = ((row + 1) * TILE) / H - inset;
  return { u0, u1, v0, v1 };
}
