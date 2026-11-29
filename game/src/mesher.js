// Turns a 16 x 16 render column of the world into triangles: only faces that meet air (or
// water, or a torch) are kept, each corner gets ambient-occlusion darkening, and every face
// is shaded by its direction so blocks read as cubes without a lightmap. Water is meshed into
// its own buffer so the renderer can blend it after the solid ground.

import { AIR, BLOCKS, CHUNK, SHARD_TORCH, TORCH, WATER, WORLD } from './config.js';
import { tileUV } from './atlas.js';

const TORCH_TILE = 15;

// Corners are in block-local 0/1 coordinates, counter-clockwise seen from outside the face.
// The UV pairs line up with them: (0,1) is the bottom-left of an upright tile.
const FACES = [
  { dir: [1, 0, 0], corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], uvs: [[0, 1], [1, 1], [1, 0], [0, 0]], face: 1, shade: 0.8 },
  { dir: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], uvs: [[0, 1], [1, 1], [1, 0], [0, 0]], face: 1, shade: 0.74 },
  { dir: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], uvs: [[0, 1], [1, 1], [1, 0], [0, 0]], face: 0, shade: 1.0 },
  { dir: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], uvs: [[0, 1], [1, 1], [1, 0], [0, 0]], face: 2, shade: 0.52 },
  { dir: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], uvs: [[0, 1], [1, 1], [1, 0], [0, 0]], face: 1, shade: 0.68 },
  { dir: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], uvs: [[0, 1], [1, 1], [1, 0], [0, 0]], face: 1, shade: 0.62 },
];

const AO_LEVELS = [0.44, 0.62, 0.82, 1.0];

/** Is this block one that hides the face behind it? */
function hides(world, x, y, z) {
  const b = world.get(x, y, z);
  return b !== AIR && BLOCKS[b] !== null && BLOCKS[b].opaque;
}

export function isWaterBlock(b) {
  return b === WATER;
}

class Buffer {
  constructor() {
    this.pos = [];
    this.uv = [];
    this.shade = [];
    this.index = [];
  }

  get empty() {
    return this.index.length === 0;
  }

  vertex(x, y, z, u, v, shade) {
    this.pos.push(x, y, z);
    this.uv.push(u, v);
    this.shade.push(shade);
  }

  pack() {
    return {
      positions: new Float32Array(this.pos),
      uvs: new Float32Array(this.uv),
      shades: new Float32Array(this.shade),
      indices: new Uint32Array(this.index),
      count: this.index.length,
    };
  }
}

/** Emit a face for one block, with baked ambient occlusion per corner. */
function emitFace(world, buffer, bx, by, bz, face, tile, x, y, z, scale = 1, offset = [0, 0, 0]) {
  const base = buffer.pos.length / 3;
  const t = tileUV(tile);
  const normalAxis = face.dir[0] !== 0 ? 0 : face.dir[1] !== 0 ? 1 : 2;
  const t1 = normalAxis === 0 ? 1 : 0;
  const t2 = normalAxis === 2 ? 1 : 2;
  for (let i = 0; i < 4; i += 1) {
    const c = face.corners[i];
    const d = [c[0] * 2 - 1, c[1] * 2 - 1, c[2] * 2 - 1];
    const n1 = [face.dir[0], face.dir[1], face.dir[2]];
    n1[t1] += d[t1];
    const n2 = [face.dir[0], face.dir[1], face.dir[2]];
    n2[t2] += d[t2];
    const n3 = [face.dir[0], face.dir[1], face.dir[2]];
    n3[t1] += d[t1];
    n3[t2] += d[t2];
    const s1 = hides(world, bx + n1[0], by + n1[1], bz + n1[2]) ? 1 : 0;
    const s2 = hides(world, bx + n2[0], by + n2[1], bz + n2[2]) ? 1 : 0;
    const sc = hides(world, bx + n3[0], by + n3[1], bz + n3[2]) ? 1 : 0;
    const ao = AO_LEVELS[s1 && s2 ? 0 : 3 - (s1 + s2 + sc)];
    const uv = face.uvs[i];
    buffer.vertex(
      x + c[0] * scale + offset[0],
      y + c[1] * scale + offset[1],
      z + c[2] * scale + offset[2],
      uv[0] ? t.u1 : t.u0,
      uv[1] ? t.v1 : t.v0,
      face.shade * ao,
    );
  }
  // Two triangles, wound to match the corner order.
  buffer.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/** A torch is a narrow post, not a full cube: four sides and a glowing top. */
function emitTorch(world, buffer, bx, by, bz, tile = TORCH_TILE) {
  const a = 0.15;
  const b = 0.85;
  const h = 0.64;
  const t = tileUV(tile);
  const sides = [
    { corners: [[a, 0, b], [b, 0, b], [b, h, b], [a, h, b]], shade: 0.95 },
    { corners: [[b, 0, a], [a, 0, a], [a, h, a], [b, h, a]], shade: 0.8 },
    { corners: [[b, 0, b], [b, 0, a], [b, h, a], [b, h, b]], shade: 0.88 },
    { corners: [[a, 0, a], [a, 0, b], [a, h, b], [a, h, a]], shade: 0.78 },
  ];
  const uvs = [[0, 1], [1, 1], [1, 0], [0, 0]];
  for (const side of sides) {
    const base = buffer.pos.length / 3;
    for (let i = 0; i < 4; i += 1) {
      const c = side.corners[i];
      buffer.vertex(bx + c[0], by + c[1], bz + c[2], uvs[i][0] ? t.u1 : t.u0, uvs[i][1] ? t.v1 : t.v0, side.shade);
    }
    buffer.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const base = buffer.pos.length / 3;
  const top = [[a, h, a], [a, h, b], [b, h, b], [b, h, a]];
  for (let i = 0; i < 4; i += 1) {
    buffer.vertex(bx + top[i][0], by + top[i][1], bz + top[i][2], uvs[i][0] ? t.u1 : t.u0, uvs[i][1] ? t.v1 : t.v0, 1.15);
  }
  buffer.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

/**
 * Mesh one render column. Returns `{ opaque, water }`, each a packed buffer or null when
 * that pass has nothing to draw.
 */
export function buildChunkMesh(world, cx, cz) {
  const opaque = new Buffer();
  const water = new Buffer();
  const x0 = cx * CHUNK;
  const z0 = cz * CHUNK;
  for (let z = z0; z < z0 + CHUNK; z += 1) {
    for (let x = x0; x < x0 + CHUNK; x += 1) {
      for (let y = 0; y < WORLD.sy; y += 1) {
        const id = world.get(x, y, z);
        if (id === AIR) continue;
        const block = BLOCKS[id];
        if (!block) continue;
        if (id === TORCH) {
          emitTorch(world, opaque, x, y, z, TORCH_TILE);
          continue;
        }
        if (id === SHARD_TORCH) {
          emitTorch(world, opaque, x, y, z, 29);
          continue;
        }
        if (block.liquid) {
          for (const face of FACES) {
            const nx = x + face.dir[0];
            const ny = y + face.dir[1];
            const nz = z + face.dir[2];
            const neighbor = world.get(nx, ny, nz);
            if (neighbor === WATER || (neighbor !== AIR && BLOCKS[neighbor]?.opaque)) continue;
            const t = tileUV(block.tiles[0]);
            const base = water.pos.length / 3;
            for (let i = 0; i < 4; i += 1) {
              const c = face.corners[i];
              const uv = face.uvs[i];
              water.vertex(x + c[0], y + c[1] - 0.08, z + c[2], uv[0] ? t.u1 : t.u0, uv[1] ? t.v1 : t.v0, face.dir[1] > 0 ? 1.0 : 0.78);
            }
            water.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
          }
          continue;
        }
        for (const face of FACES) {
          const nx = x + face.dir[0];
          const ny = y + face.dir[1];
          const nz = z + face.dir[2];
          if (hides(world, nx, ny, nz)) continue;
          const tile = block.tiles[face.face];
          emitFace(world, opaque, x, y, z, face, tile, x, y, z);
        }
      }
    }
  }
  return {
    opaque: opaque.empty ? null : opaque.pack(),
    water: water.empty ? null : water.pack(),
  };
}
