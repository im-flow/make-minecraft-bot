// The WebGL renderer: an analytic sky, the meshed islands, blended water, mobs and loose
// shards built from boxes, break particles, the block outline, drifting clouds and the
// first-person hand. Meshes are built lazily, a few dirty columns per frame, so mining never
// stalls the frame.

import { BLOCKS, MOBS, isBlockItem, itemTile } from './config.js';
import { buildAtlas, tileUV } from './atlas.js';
import { buildChunkMesh } from './mesher.js';
import {
  CHUNK_FS, CHUNK_VS, LINE_FS, LINE_VS, SKY_FS, SKY_VS, SOLID_FS, SOLID_VS,
} from './shaders.js';
import {
  cameraBasis, createDynamicVAO, createMeshVAO, drawDynamic, makeProgram, multiply,
  perspective, translation, viewMatrix,
} from './gl.js';

const FOG_NEAR = 46;
const FOG_FAR = 165;

/** Convert 0xrrggbb to an rgb triplet in 0..1. */
function rgb(hex) {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

/** The six faces of a box as (normal, four corners) in 0..1 space. */
const BOX_FACES = [
  { n: [1, 0, 0], corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.82 },
  { n: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.74 },
  { n: [0, 1, 0], corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], shade: 1.0 },
  { n: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.55 },
  { n: [0, 1, 0], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.7 },
  { n: [0, 1, 0], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.64 },
];

/** Accumulates untextured box vertices (position + rgba) for the solid program. */
class SolidGeo {
  constructor() {
    this.pos = [];
    this.col = [];
  }

  get empty() {
    return this.pos.length === 0;
  }

  box(cx, cy, cz, sx, sy, sz, color, alpha = 1, yaw = 0, emissive = 0) {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const transform = (x, z) => {
      const lx = (x - 0.5) * sx;
      const lz = (z - 0.5) * sz;
      return [cx + lx * cos - lz * sin, cz + lx * sin + lz * cos];
    };
    for (const face of BOX_FACES) {
      const shade = emissive ? 1.15 : face.shade;
      const pts = face.corners.map((c) => {
        const [x, z] = transform(c[0], c[2]);
        return [x, cy + c[1] * sy, z];
      });
      const order = [0, 1, 2, 0, 2, 3];
      for (const i of order) {
        this.pos.push(pts[i][0], pts[i][1], pts[i][2]);
        this.col.push(color[0] * shade, color[1] * shade, color[2] * shade, alpha);
      }
    }
  }

  merge(other) {
    for (let i = 0; i < other.pos.length; i += 1) this.pos.push(other.pos[i]);
    for (let i = 0; i < other.col.length; i += 1) this.col.push(other.col[i]);
  }

  /** An octahedral crystal: the shape of the Sky Core and of every floating shard. */
  octa(cx, cy, cz, rx, ry, rz, color, alpha = 1, yaw = 0, emissive = 0) {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const pts = [
      [0, ry, 0], [rx, 0, 0], [0, 0, rz], [-rx, 0, 0], [0, 0, -rz], [0, -ry, 0],
    ].map(([x, y, z]) => [cx + x * cos - z * sin, cy + y, cz + x * sin + z * cos]);
    const faces = [
      [0, 2, 1, 1.15], [0, 3, 2, 1.0], [0, 4, 3, 0.86], [0, 1, 4, 0.94],
      [5, 1, 2, 0.7], [5, 2, 3, 0.62], [5, 3, 4, 0.52], [5, 4, 1, 0.78],
    ];
    for (const [a, b, c, shade] of faces) {
      for (const i of [a, b, c]) {
        this.pos.push(pts[i][0], pts[i][1], pts[i][2]);
        const lit = emissive ? shade * 1.15 : shade;
        this.col.push(color[0] * lit, color[1] * lit, color[2] * lit, alpha);
      }
    }
  }
}

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser has no WebGL2 support, which OVERUNDER needs.');
    this.gl = gl;
    this.canvas = canvas;
    this.chunkProgram = makeProgram(gl, CHUNK_VS, CHUNK_FS);
    this.solidProgram = makeProgram(gl, SOLID_VS, SOLID_FS);
    this.skyProgram = makeProgram(gl, SKY_VS, SKY_FS);
    this.lineProgram = makeProgram(gl, LINE_VS, LINE_FS);

    this.atlas = buildAtlas();
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.atlas.width, this.atlas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.pixels);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));

    this.chunks = new Map();
    this.dyn = createDynamicVAO(gl);
    this.heldCache = { id: -1, vao: null, count: 0 };
    this.particleColors = this.buildParticleColors();
    this.buildStaticBuffers();

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.resize();
  }

  /** Average colour of every block's side tile, for break particles. */
  buildParticleColors() {
    const colors = new Map();
    const { pixels, width } = this.atlas;
    for (const block of BLOCKS) {
      if (!block) continue;
      const tile = block.tiles[1];
      const ox = (tile % 8) * 32;
      const oy = Math.floor(tile / 8) * 32;
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = 0; y < 32; y += 3) {
        for (let x = 0; x < 32; x += 3) {
          const o = ((oy + y) * width + ox + x) * 4;
          if (pixels[o + 3] < 40) continue;
          r += pixels[o];
          g += pixels[o + 1];
          b += pixels[o + 2];
          n += 1;
        }
      }
      colors.set(block.id, n ? [r / n / 255, g / n / 255, b / n / 255] : [1, 0, 1]);
    }
    return colors;
  }

  buildStaticBuffers() {
    const gl = this.gl;
    // One big triangle that covers the screen, for the sky shader.
    this.skyVAO = gl.createVertexArray();
    gl.bindVertexArray(this.skyVAO);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // The block outline: twelve edges of a unit cube.
    const e = 0.002;
    const a = -e;
    const b = 1 + e;
    const edges = [];
    const corner = (x, y, z) => [x ? b : a, y ? b : a, z ? b : a];
    for (const axis of [0, 1, 2]) {
      for (const p of [0, 1]) {
        for (const q of [0, 1]) {
          const start = [0, 0, 0];
          const end = [0, 0, 0];
          const t1 = (axis + 1) % 3;
          const t2 = (axis + 2) % 3;
          end[axis] = 1;
          start[t1] = p;
          end[t1] = p;
          start[t2] = q;
          end[t2] = q;
          edges.push(...corner(...start), ...corner(...end));
        }
      }
    }
    this.outlineVAO = gl.createVertexArray();
    gl.bindVertexArray(this.outlineVAO);
    const lineBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(edges), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.outlineCount = edges.length / 3;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.floor(this.canvas.clientWidth * dpr);
    const height = Math.floor(this.canvas.clientHeight * dpr);
    if (width > 0 && height > 0 && (this.canvas.width !== width || this.canvas.height !== height)) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  /** Upload a column's meshes, replacing what was there. */
  uploadChunk(key, mesh, world) {
    const gl = this.gl;
    const previous = this.chunks.get(key);
    if (previous) {
      if (previous.opaque) gl.deleteVertexArray(previous.opaque.vao);
      if (previous.water) gl.deleteVertexArray(previous.water.vao);
    }
    if (!mesh.opaque && !mesh.water) {
      this.chunks.delete(key);
      world?.dirty.delete(key);
      return;
    }
    this.chunks.set(key, {
      opaque: mesh.opaque ? createMeshVAO(gl, mesh.opaque) : null,
      water: mesh.water ? createMeshVAO(gl, mesh.water) : null,
    });
    world?.dirty.delete(key);
  }

  /** Drop every uploaded column, before a different world takes over. */
  clearChunks() {
    const gl = this.gl;
    for (const chunk of this.chunks.values()) {
      if (chunk.opaque) gl.deleteVertexArray(chunk.opaque.vao);
      if (chunk.water) gl.deleteVertexArray(chunk.water.vao);
    }
    this.chunks.clear();
  }

  /** Rebuild dirty columns; the first call builds the whole world. */
  rebuild(world, budget = 6) {
    if (world.dirty.size === 0) return;
    let built = 0;
    for (const key of world.dirty) {
      if (built >= budget) break;
      const [cx, cz] = key.split(':').map(Number);
      const mesh = buildChunkMesh(world, cx, cz);
      this.uploadChunk(key, mesh, world);
      built += 1;
    }
  }

  buildAll(world) {
    const keys = Array.from(world.columns);
    for (const key of keys) {
      const [cx, cz] = key.split(':').map(Number);
      this.uploadChunk(key, buildChunkMesh(world, cx, cz), world);
    }
    world.dirty.clear();
  }

  /** Build (or reuse) the small held-item mesh for the selected slot. */
  heldMesh(id) {
    if (this.heldCache.id === id) return this.heldCache;
    const gl = this.gl;
    if (this.heldCache.vao) gl.deleteVertexArray(this.heldCache.vao);
    const cache = { id, vao: null, count: 0 };
    if (!id) {
      this.heldCache = cache;
      return cache;
    }
    const positions = [];
    const uvs = [];
    const shades = [];
    const indices = [];
    const isBlock = isBlockItem(id);
    if (isBlock) {
      const block = BLOCKS[id];
      const size = 0.17;
      const cx = 0.5;
      const cy = -0.42;
      const cz = -0.92;
      const rot = 0.55;
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const faces = [
        { dir: [1, 0, 0], tile: block.tiles[1], shade: 0.85, corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
        { dir: [-1, 0, 0], tile: block.tiles[1], shade: 0.72, corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
        { dir: [0, 1, 0], tile: block.tiles[0], shade: 1.0, corners: [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
        { dir: [0, -1, 0], tile: block.tiles[2], shade: 0.5, corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
        { dir: [0, 0, 1], tile: block.tiles[1], shade: 0.72, corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
        { dir: [0, 0, -1], tile: block.tiles[1], shade: 0.65, corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
      ];
      for (const face of faces) {
        const base = positions.length / 3;
        const t = tileUV(face.tile);
        for (let i = 0; i < 4; i += 1) {
          const c = face.corners[i];
          const lx = (c[0] - 0.5) * size;
          const ly = (c[1] - 0.5) * size;
          const lz = (c[2] - 0.5) * size;
          positions.push(cx + lx * cos - lz * sin, cy + ly, cz + lx * sin + lz * cos);
          uvs.push(face.uv[i][0] ? t.u1 : t.u0, face.uv[i][1] ? t.v1 : t.v0);
          shades.push(face.shade);
        }
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      }
    } else {
      // A flat sprite for tools, food and shards.
      const t = tileUV(itemTile(id));
      const w = 0.055;
      const cx = 0.48;
      const cy = -0.4;
      const cz = -0.98;
      const corners = [[-w, -w], [w, -w], [w, w], [-w, w]];
      const uv = [[0, 1], [1, 1], [1, 0], [0, 0]];
      for (let i = 0; i < 4; i += 1) {
        positions.push(cx + corners[i][0], cy + corners[i][1], cz);
        uvs.push(uv[i][0] ? t.u1 : t.u0, uv[i][1] ? t.v1 : t.v0);
        shades.push(1.05);
      }
      indices.push(0, 1, 2, 0, 2, 3);
    }
    const mesh = createMeshVAO(gl, {
      positions: new Float32Array(positions),
      uvs: new Float32Array(uvs),
      shades: new Float32Array(shades),
      indices: new Uint32Array(indices),
    });
    cache.vao = mesh.vao;
    cache.count = mesh.count;
    this.heldCache = cache;
    return cache;
  }

  /** Upload up to eight torch lights into a program's pool uniforms. */
  applyLights(program, lights) {
    const gl = this.gl;
    const chosen = (lights ?? []).slice(0, 8);
    const pos = new Float32Array(24);
    const col = new Float32Array(24);
    const rad = new Float32Array(8);
    chosen.forEach((light, i) => {
      pos[i * 3] = light.x;
      pos[i * 3 + 1] = light.y ?? 0;
      pos[i * 3 + 2] = light.z;
      const c = light.violet ? [0.5, 0.28, 0.95] : [1.0, 0.68, 0.32];
      col[i * 3] = c[0];
      col[i * 3 + 1] = c[1];
      col[i * 3 + 2] = c[2];
      rad[i] = light.violet ? 5.0 : 7.8;
    });
    gl.uniform1i(program.u('uLightCount'), chosen.length);
    gl.uniform3fv(program.u('uLightPos[0]'), pos);
    gl.uniform3fv(program.u('uLightColor[0]'), col);
    gl.uniform1fv(program.u('uLightRadius[0]'), rad);
  }

  /** The Sky Core: a pulsing violet crystal that grows with each charged stage. */
  buildCore(scene, geo) {
    const core = scene.core;
    if (!core) return;
    const time = scene.time;
    const stage = core.stage ?? 0;
    const dim = core.night ? 0.4 : 1;
    const pulse = 0.88 + Math.sin(time * 2.1) * 0.12;
    const r = (0.55 + stage * 0.13) * pulse;
    const y = core.y + Math.sin(time * 1.3) * 0.12;
    const violet = [0.72 * dim, 0.48 * dim, 1.0 * dim];
    geo.octa(core.x, y, core.z, r, r * 1.5, r, violet, 1, time * 0.7, 1);
    if (stage >= 1) {
      geo.octa(core.x, y, core.z, r * 1.75, r * 2.1, r * 1.75, [0.6 * dim, 0.35 * dim, 1 * dim], 0.16, -time * 0.4, 1);
    }
    geo.box(core.x, y - r * 0.2, core.z, 2.1 * r + 0.5, 0.045, 0.08, violet, 0.85, time * 1.1, 1);
    geo.box(core.x, y - r * 0.2, core.z, 0.08, 0.045, 2.1 * r + 0.5, violet, 0.85, time * 1.1, 1);
    if (stage >= 2) {
      for (let i = 0; i < 4; i += 1) {
        const a = time * 0.9 + (i / 4) * Math.PI * 2;
        geo.octa(core.x + Math.cos(a) * (r + 0.8), y + Math.sin(time * 1.6 + i) * 0.5, core.z + Math.sin(a) * (r + 0.8), 0.1, 0.16, 0.1, violet, 1, 0, 1);
      }
    }
    if (stage >= 3) {
      geo.box(core.x, core.y + 4.2, core.z, 0.12, 8, 0.12, [0.8 * dim, 0.6 * dim, 1 * dim], 0.45, 0, 1);
    }
  }

  /** Loose violet shards under the hub and the unopened Drift caches. */
  buildTreasure(scene, geo) {
    const time = scene.time;
    const eye = scene.camera;
    const near = (x, y, z, radius) => Math.hypot(x - eye.x, y - eye.y, z - eye.z) < radius;
    for (const shard of scene.trail ?? []) {
      if (shard.taken || !near(shard.x, shard.y, shard.z, 42)) continue;
      const bob = Math.sin(time * 2 + shard.z) * 0.12;
      geo.octa(shard.x, shard.y + bob, shard.z, 0.13, 0.2, 0.13, [0.78, 0.56, 1], 1, time, 1);
      geo.octa(shard.x, shard.y + bob, shard.z, 0.24, 0.34, 0.24, [0.6, 0.34, 1], 0.18, time, 1);
    }
    for (const bolt of scene.projectiles ?? []) {
      geo.octa(bolt.x, bolt.y, bolt.z, 0.1, 0.15, 0.1, [0.82, 0.56, 1], 1, time * 3, 1);
      geo.octa(bolt.x, bolt.y, bolt.z, 0.2, 0.28, 0.2, [0.55, 0.28, 1], 0.22, time * 3, 1);
    }
    for (const cache of scene.caches ?? []) {
      if (cache.opened || !near(cache.x, cache.y, cache.z, 30)) continue;
      const bob = Math.sin(time * 1.6 + cache.x) * 0.08;
      // A small chest rather than a flat box: dark body, paler lid, a violet keyhole and
      // one shard hovering over it as the reward beacon.
      geo.box(cache.x, cache.y + bob + 0.1, cache.z, 0.64, 0.34, 0.48, [0.38, 0.25, 0.16], 1, 0.4);
      geo.box(cache.x, cache.y + bob + 0.31, cache.z, 0.68, 0.16, 0.52, [0.56, 0.38, 0.22], 1, 0.4);
      geo.box(cache.x, cache.y + bob + 0.32, cache.z, 0.1, 0.14, 0.54, [0.82, 0.6, 1], 0.95, 0.4, 1);
      geo.octa(cache.x, cache.y + bob + 0.78, cache.z, 0.11, 0.17, 0.11, [0.82, 0.62, 1], 1, time, 1);
      geo.octa(cache.x, cache.y + bob + 0.78, cache.z, 0.21, 0.29, 0.21, [0.58, 0.34, 1], 0.16, time, 1);
    }
  }

  /** Boxes for every mob, loose shard and break particle. */
  buildEntities(scene, geo) {
    const time = scene.time;
    for (const mob of scene.mobs) {
      if (mob.dead) continue;
      const def = MOBS[mob.type];
      const hurt = mob.hurt > 0;
      const body = rgb(def.color);
      const dark = rgb(def.dark);
      const c = hurt ? [1, 0.55, 0.55] : body;
      const yaw = mob.yaw;
      const bob = Math.sin(mob.walkPhase * 2) * 0.04;
      if (mob.type === 'woolkin') {
        // Fleecy body, a pale face pushed forward and two eyes on its front, so a
        // Woolkin reads as a creature from any angle rather than a crate.
        geo.box(mob.x, mob.y + 0.6 + bob, mob.z, 0.9, 0.62, 0.66, c, 1, yaw);
        geo.box(mob.x, mob.y + 0.62 + bob, mob.z, 0.78, 0.5, 0.52, hurt ? [1, 0.6, 0.6] : rgb(0xf2e7d0), 1, yaw);
        const fwdX = -Math.sin(yaw);
        const fwdZ = -Math.cos(yaw);
        const sideX = Math.cos(yaw);
        const sideZ = -Math.sin(yaw);
        const hx = mob.x + fwdX * 0.42;
        const hz = mob.z + fwdZ * 0.42;
        geo.box(hx, mob.y + 0.78 + bob, hz, 0.46, 0.44, 0.44, c, 1, yaw);
        for (const s of [-1, 1]) {
          geo.box(
            hx + fwdX * 0.23 + sideX * s * 0.1,
            mob.y + 0.84 + bob,
            hz + fwdZ * 0.23 + sideZ * s * 0.1,
            0.1, 0.11, 0.1, rgb(0x2b2320), 1, yaw,
          );
        }
        // A pair of little ears above the face.
        for (const s of [-1, 1]) {
          geo.box(hx + sideX * s * 0.15, mob.y + 1.02 + bob, hz + sideZ * s * 0.15, 0.1, 0.14, 0.1, rgb(0xb09a76), 1, yaw);
        }
      } else if (mob.type === 'husk') {
        geo.box(mob.x, mob.y + 0.95, mob.z, 0.72, 0.8, 0.42, c, 1, yaw);
        geo.box(mob.x, mob.y + 1.52, mob.z, 0.5, 0.48, 0.46, c, 1, yaw);
        geo.box(mob.x + Math.sin(yaw) * -0.2, mob.y + 1.55, mob.z + Math.cos(yaw) * -0.2, 0.34, 0.1, 0.06, rgb(0xffb35e), 1, yaw, 1);
        const swing = Math.sin(mob.walkPhase) * 0.22;
        geo.box(mob.x - 0.5, mob.y + 0.95 + swing, mob.z, 0.22, 0.62, 0.22, dark, 1, yaw);
        geo.box(mob.x + 0.5, mob.y + 0.95 - swing, mob.z, 0.22, 0.62, 0.22, dark, 1, yaw);
        geo.box(mob.x - 0.18, mob.y + 0.28, mob.z, 0.26, 0.56, 0.26, dark, 1, yaw);
        geo.box(mob.x + 0.18, mob.y + 0.28, mob.z, 0.26, 0.56, 0.26, dark, 1, yaw);
      } else {
        geo.box(mob.x, mob.y + 0.95, mob.z, 0.42, 0.82, 0.3, c, 1, yaw);
        geo.box(mob.x, mob.y + 1.52, mob.z, 0.42, 0.42, 0.4, c, 1, yaw);
        geo.box(mob.x, mob.y + 1.55, mob.z + 0.22, 0.26, 0.07, 0.04, rgb(0xc98bff), 1, yaw, 1);
        const swing = Math.sin(mob.walkPhase) * 0.3;
        geo.box(mob.x - 0.32, mob.y + 1.0 + swing, mob.z, 0.12, 0.7, 0.12, dark, 1, yaw);
        geo.box(mob.x + 0.32, mob.y + 1.0 - swing, mob.z, 0.12, 0.7, 0.12, dark, 1, yaw);
        geo.box(mob.x - 0.12, mob.y + 0.3, mob.z, 0.14, 0.6, 0.14, dark, 1, yaw);
        geo.box(mob.x + 0.12, mob.y + 0.3, mob.z, 0.14, 0.6, 0.14, dark, 1, yaw);
      }
      // Hostile mobs read at a glance: a camera-facing health bar over the head.
      if (def.hostile) {
        const barY = mob.y + def.height + 0.38;
        const yawBar = scene.camera.yaw;
        const right = [Math.cos(yawBar), 0, -Math.sin(yawBar)];
        const frac = Math.max(0, Math.min(1, mob.health / mob.maxHealth));
        const w = 0.7 * frac;
        const off = -0.35 + w / 2;
        const tint = frac > 0.55 ? [0.42, 0.94, 0.52] : frac > 0.28 ? [1.0, 0.78, 0.3] : [1.0, 0.32, 0.28];
        geo.box(mob.x, barY, mob.z, 0.84, 0.13, 0.07, [0.03, 0.02, 0.05], 0.92, yawBar);
        geo.box(mob.x + right[0] * off, barY + 0.005, mob.z + right[2] * off, w, 0.085, 0.03, tint, 1, yawBar, 1);
      }
    }
    for (const drop of scene.drops) {
      const bob = Math.sin(time * 3 + drop.phase) * 0.06;
      // A crystal, matching the shard trail and the Sky Core, with a soft glow around it.
      geo.octa(drop.x, drop.y + bob, drop.z, 0.12, 0.2, 0.12, [0.82, 0.62, 1], 1, time * 2 + drop.phase, 1);
      geo.octa(drop.x, drop.y + bob, drop.z, 0.23, 0.33, 0.23, [0.58, 0.34, 1], 0.2, time * 2 + drop.phase, 1);
    }
    for (const p of scene.particles) {
      const size = p.size;
      geo.box(p.x, p.y, p.z, size, size, size, p.color, 1, p.spin);
    }
  }

  render(scene) {
    const gl = this.gl;
    this.resize();
    const width = this.canvas.width;
    const height = this.canvas.height;
    gl.viewport(0, 0, width, height);
    const { camera, day } = scene;
    gl.clearColor(day.horizon[0], day.horizon[1], day.horizon[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect = width / Math.max(1, height);
    const proj = perspective(camera.fov, aspect, 0.06, 520);
    const eye = [camera.x, camera.y, camera.z];
    const view = viewMatrix(eye, camera.yaw, camera.pitch);
    const vp = multiply(new Float32Array(16), proj, view);
    const basis = cameraBasis(camera.yaw, camera.pitch);
    const tanHalf = Math.tan(camera.fov / 2);

    // Sky (no depth, so it sits behind everything).
    gl.depthMask(false);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.skyProgram.program);
    gl.uniform3f(this.skyProgram.u('uRight'), basis.right[0], basis.right[1], basis.right[2]);
    gl.uniform3f(this.skyProgram.u('uUp'), basis.up[0], basis.up[1], basis.up[2]);
    gl.uniform3f(this.skyProgram.u('uForward'), basis.forward[0], basis.forward[1], basis.forward[2]);
    gl.uniform1f(this.skyProgram.u('uTanHalf'), tanHalf);
    gl.uniform1f(this.skyProgram.u('uAspect'), aspect);
    gl.uniform3f(this.skyProgram.u('uSunDir'), day.sunDir[0], day.sunDir[1], day.sunDir[2]);
    gl.uniform3f(this.skyProgram.u('uZenith'), day.zenith[0], day.zenith[1], day.zenith[2]);
    gl.uniform3f(this.skyProgram.u('uHorizon'), day.horizon[0], day.horizon[1], day.horizon[2]);
    gl.uniform3f(this.skyProgram.u('uSunColor'), day.sunColor[0], day.sunColor[1], day.sunColor[2]);
    gl.uniform3f(this.skyProgram.u('uCloudColor'), day.cloud[0], day.cloud[1], day.cloud[2]);
    gl.uniform3f(this.skyProgram.u('uEye'), eye[0], eye[1], eye[2]);
    gl.uniform1f(this.skyProgram.u('uNight'), day.night);
    gl.uniform1f(this.skyProgram.u('uTime'), scene.time);
    gl.bindVertexArray(this.skyVAO);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);

    // Solid terrain.
    const cp = this.chunkProgram;
    gl.useProgram(cp.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(cp.u('uTex'), 0);
    gl.uniformMatrix4fv(cp.u('uViewProj'), false, vp);
    gl.uniform3f(cp.u('uFogColor'), day.fog[0], day.fog[1], day.fog[2]);
    gl.uniform3f(cp.u('uEye'), eye[0], eye[1], eye[2]);
    gl.uniform1f(cp.u('uFogNear'), FOG_NEAR);
    gl.uniform1f(cp.u('uFogFar'), FOG_FAR);
    gl.uniform1f(cp.u('uAmbient'), day.ambient);
    gl.uniform3f(cp.u('uSunDir'), day.sunDir[0], day.sunDir[1], day.sunDir[2]);
    gl.uniform3f(cp.u('uSunColor'), day.sunColor[0], day.sunColor[1], day.sunColor[2]);
    gl.uniform1f(cp.u('uAlpha'), 1);
    this.applyLights(cp, scene.lights);
    for (const chunk of this.chunks.values()) {
      if (!chunk.opaque) continue;
      gl.bindVertexArray(chunk.opaque.vao);
      gl.drawElements(gl.TRIANGLES, chunk.opaque.count, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);

    // Mobs, loose shards, caches, the Sky Core and break particles.
    const geo = new SolidGeo();
    this.buildEntities(scene, geo);
    this.buildTreasure(scene, geo);
    this.buildCore(scene, geo);
    if (!geo.empty) {
      const sp = this.solidProgram;
      gl.useProgram(sp.program);
      gl.uniformMatrix4fv(sp.u('uViewProj'), false, vp);
      gl.uniform3f(sp.u('uFogColor'), day.fog[0], day.fog[1], day.fog[2]);
      gl.uniform3f(sp.u('uEye'), eye[0], eye[1], eye[2]);
      gl.uniform1f(sp.u('uFogNear'), FOG_NEAR);
      gl.uniform1f(sp.u('uFogFar'), FOG_FAR);
      gl.uniform1f(sp.u('uAmbient'), day.ambient);
      gl.uniform1f(sp.u('uUnlit'), 0);
      this.applyLights(sp, scene.lights);
      drawDynamic(gl, this.dyn, new Float32Array(geo.pos), new Float32Array(geo.col));
    }

    // Water, blended and without depth writes.
    gl.depthMask(false);
    gl.useProgram(cp.program);
    gl.uniform1f(cp.u('uAlpha'), 0.78);
    for (const chunk of this.chunks.values()) {
      if (!chunk.water) continue;
      gl.bindVertexArray(chunk.water.vao);
      gl.drawElements(gl.TRIANGLES, chunk.water.count, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
    gl.uniform1f(cp.u('uAlpha'), 1);
    gl.depthMask(true);

    // The targeted block's outline.
    if (scene.highlight) {
      const lp = this.lineProgram;
      gl.useProgram(lp.program);
      gl.uniformMatrix4fv(lp.u('uViewProj'), false, vp);
      gl.uniform4f(lp.u('uColor'), 0.05, 0.03, 0.09, 0.85);
      gl.bindVertexArray(this.outlineVAO);
      gl.drawArrays(gl.LINES, 0, this.outlineCount);
      gl.bindVertexArray(null);
    }

    // The hand, drawn last over a cleared depth buffer so it never clips into the world.
    if (scene.heldId) {
      const held = this.heldMesh(scene.heldId);
      if (held.vao) {
        gl.clear(gl.DEPTH_BUFFER_BIT);
        const bob = translation(scene.handBob[0], scene.handBob[1], 0);
        const handProj = multiply(new Float32Array(16), proj, bob);
        gl.useProgram(cp.program);
        gl.uniformMatrix4fv(cp.u('uViewProj'), false, handProj);
        gl.uniform3f(cp.u('uEye'), 0, 0, 0);
        gl.uniform1f(cp.u('uFogNear'), 500);
        gl.uniform1f(cp.u('uFogFar'), 900);
        gl.uniform1i(cp.u('uLightCount'), 0);
        gl.bindVertexArray(held.vao);
        gl.drawElements(gl.TRIANGLES, held.count, gl.UNSIGNED_INT, 0);
        gl.bindVertexArray(null);
      }
    }
  }
}
