// The sky-world's voxel store: one flat byte array of block ids, cut into 16 x 16 render
// columns, plus the tiny save format (the seed rebuilds the world; only the player's edits
// are stored) and the queries the rest of the game asks of it.

import { AIR, BLOCKS, CHUNK, WORLD } from './config.js';

const AREA = WORLD.sx * WORLD.sz;
const VOLUME = AREA * WORLD.sy;

export class World {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.data = new Uint8Array(VOLUME);
    /** Edits since generation, so a save only carries what the player changed. */
    this.edits = new Map();
    /** Render columns that exist (islands do not fill the whole box) and need a mesh. */
    this.columns = new Set();
    this.dirty = new Set();
    this.solidCount = 0;
  }

  index(x, y, z) {
    return x + z * WORLD.sx + y * AREA;
  }

  inBounds(x, y, z) {
    return x >= 0 && x < WORLD.sx && z >= 0 && z < WORLD.sz && y >= 0 && y < WORLD.sy;
  }

  /** The block at a cell, with air beyond the world's edges. */
  get(x, y, z) {
    if (x < 0 || x >= WORLD.sx || z < 0 || z >= WORLD.sz || y < 0 || y >= WORLD.sy) return AIR;
    return this.data[x + z * WORLD.sx + y * AREA];
  }

  isSolid(x, y, z) {
    const b = this.get(x, y, z);
    return b !== AIR && BLOCKS[b] !== null && BLOCKS[b].solid;
  }

  isOpaque(x, y, z) {
    const b = this.get(x, y, z);
    return b !== AIR && BLOCKS[b] !== null && BLOCKS[b].opaque;
  }

  isLiquid(x, y, z) {
    return this.get(x, y, z) === 5;
  }

  /** Generation writes through here: no dirty tracking, no edit log. */
  putRaw(x, y, z, id) {
    if (!this.inBounds(x, y, z)) return;
    const i = x + z * WORLD.sx + y * AREA;
    const old = this.data[i];
    if (old === id) return;
    if (old !== AIR) this.solidCount -= 1;
    if (id !== AIR) this.solidCount += 1;
    this.data[i] = id;
    this.columns.add((x >> 4) + ':' + (z >> 4));
  }

  /** The player writes through here, so the change reaches the meshes and the save. */
  set(x, y, z, id) {
    if (!this.inBounds(x, y, z)) return false;
    const old = this.get(x, y, z);
    if (old === id) return false;
    this.putRaw(x, y, z, id);
    this.edits.set(x + z * WORLD.sx + y * AREA, id);
    this.touch(x, y, z);
    return true;
  }

  /** Mark the render column holding a cell, and any column it borders, for a new mesh. */
  touch(x, y, z) {
    const cx = x >> 4;
    const cz = z >> 4;
    this.dirty.add(cx + ':' + cz);
    const lx = x & 15;
    const lz = z & 15;
    if (lx === 0) this.dirty.add(cx - 1 + ':' + cz);
    if (lx === 15) this.dirty.add(cx + 1 + ':' + cz);
    if (lz === 0) this.dirty.add(cx + ':' + (cz - 1));
    if (lz === 15) this.dirty.add(cx + ':' + (cz + 1));
  }

  /** The highest solid block in a column at or below `fromY`, or -1. */
  topSolid(x, z, fromY = WORLD.sy - 1) {
    for (let y = Math.min(fromY, WORLD.sy - 1); y >= 0; y -= 1) {
      if (this.isSolid(x, y, z)) return y;
    }
    return -1;
  }

  /** The lowest solid block in a column at or above `fromY`, or -1. */
  bottomSolid(x, z, fromY = 0) {
    for (let y = Math.max(fromY, 0); y < WORLD.sy; y += 1) {
      if (this.isSolid(x, y, z)) return y;
    }
    return -1;
  }

  /** Does this column have anything to draw? */
  hasColumn(cx, cz) {
    return this.columns.has(cx + ':' + cz);
  }

  /** Every glowing block within `radius` of a point, for the renderer's torch light pools. */
  collectLights(cx, cy, cz, radius, max = 8) {
    const out = [];
    const r2 = radius * radius;
    const x0 = Math.max(0, cx - radius);
    const x1 = Math.min(WORLD.sx - 1, cx + radius);
    const y0 = Math.max(0, cy - radius);
    const y1 = Math.min(WORLD.sy - 1, cy + radius);
    const z0 = Math.max(0, cz - radius);
    const z1 = Math.min(WORLD.sz - 1, cz + radius);
    for (let y = y0; y <= y1; y += 1) {
      for (let z = z0; z <= z1; z += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const block = BLOCKS[this.get(x, y, z)];
          if (!block?.light) continue;
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          const dz = z + 0.5 - cz;
          if (dx * dx + dy * dy + dz * dz > r2) continue;
          out.push({ x: x + 0.5, y: y + 0.75, z: z + 0.5, violet: !!block.violet });
        }
      }
    }
    return out.slice(0, max);
  }

  /** The block id a stack of the player's would place (water is not placeable by hand). */
  serializableEdits() {
    return Array.from(this.edits.entries());
  }

  applyEdits(list) {
    for (const entry of list) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const [key, id] = entry;
      if (!Number.isInteger(key) || key < 0 || key >= VOLUME) continue;
      if (id !== 0 && !BLOCKS[id]) continue;
      const x = key % WORLD.sx;
      const z = Math.floor(key / WORLD.sx) % WORLD.sz;
      const y = Math.floor(key / AREA);
      this.putRaw(x, y, z, id);
      this.edits.set(key, id);
      this.touch(x, y, z);
    }
  }

  /** The chunk columns as sorted [cx, cz] pairs, near-to-far from a point for draw order. */
  sortedColumns(px, pz) {
    return Array.from(this.columns, (key) => {
      const [cx, cz] = key.split(':').map(Number);
      return { cx, cz, key };
    })
      .map((c) => ({ ...c, dist: Math.hypot(c.cx * CHUNK + 8 - px, c.cz * CHUNK + 8 - pz) }))
      .sort((a, b) => a.dist - b.dist);
  }
}
