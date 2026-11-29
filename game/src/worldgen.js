// Builds the floating-island archipelago: a hub island with an isle above and below it, four
// corner clusters of stacked isles, and long broken sky-bridges between them. Ore veins sit
// deep in the stone, gravitite (the gravity ore) is exposed on the islands' undersides, and
// each column records its surface so mobs know where to stand.

import {
  COAL_ORE, DIAMOND_ORE, DIRT, DRIFT_NAMES, GOLD_ORE, GRASS, GRAVITITE_ORE, IRON_ORE, LEAVES, LOG,
  PLANKS, SAND, SHARD_TORCH, SNOW, STONE, WATER, WORLD,
} from './config.js';
import { fbm2, hash3, makeRng, range } from './noise.js';

/** The five cluster centres: a hub at the middle and four corners. */
const CLUSTERS = [
  { x: 80, z: 80, main: 64, radius: 13 },
  { x: 38, z: 40, main: 64, radius: 12 },
  { x: 121, z: 38, main: 62, radius: 12 },
  { x: 40, z: 121, main: 63, radius: 12 },
  { x: 120, z: 120, main: 64, radius: 12 },
];

/** The bridges drawn between the hub and each corner cluster. */
const BRIDGES = [
  { from: 0, to: 1, lift: 0 },
  { from: 0, to: 2, lift: 1 },
  { from: 0, to: 3, lift: -1 },
  { from: 0, to: 4, lift: 0 },
];

/**
 * Carve one island into `world` and return the columns it filled. The shape is a lens: a
 * domed top and a longer tapering underside, with a ragged, noise-broken rim.
 */
function carveIsland(world, rng, cx, cy, cz, radius, thickness, style) {
  const columns = [];
  const span = Math.ceil(radius * 1.35) + 2;
  const salt = Math.floor(rng() * 9000);
  for (let dz = -span; dz <= span; dz += 1) {
    for (let dx = -span; dx <= span; dx += 1) {
      const x = cx + dx;
      const z = cz + dz;
      if (x < 2 || z < 2 || x >= WORLD.sx - 2 || z >= WORLD.sz - 2) continue;
      const wobble = fbm2(x * 0.11, z * 0.11, salt, 2);
      const rr = radius * (0.8 + wobble * 0.36);
      const d = Math.hypot(dx, dz) / rr;
      if (d > 1) continue;
      if (d > 0.82 && hash3(x, 0, z, salt + 5) < 0.3) continue;
      const dome = Math.sqrt(Math.max(0, 1 - d * d));
      const top = cy + Math.round(dome * (2.2 + wobble * 2.6));
      const bot = cy - Math.round(Math.pow(dome, 0.8) * thickness * (0.72 + wobble * 0.5));
      let cap = GRASS;
      let soil = DIRT;
      if (style === 'rime' || top > 84) {
        cap = SNOW;
        soil = STONE;
      } else if (style === 'sand' || cy < 44) {
        cap = SAND;
        soil = SAND;
      }
      for (let y = bot; y <= top; y += 1) {
        const fromTop = top - y;
        let id = STONE;
        if (fromTop === 0) id = cap;
        else if (fromTop <= (cap === GRASS ? 2 : 1)) id = soil;
        world.putRaw(x, y, z, id);
      }
      columns.push({ x, z, top, bot, cap });
    }
  }
  return columns;
}

/** Scatter a handful of ore pockets through an island's stone, deeper veins for rarer ores. */
function vein(world, rng, x, y, z, ore, size) {
  const r = 1 + rng() * size;
  const rr = Math.ceil(r);
  for (let dy = -rr; dy <= rr; dy += 1) {
    for (let dz = -rr; dz <= rr; dz += 1) {
      for (let dx = -rr; dx <= rr; dx += 1) {
        if (dx * dx + dy * dy + dz * dz > r * r) continue;
        const bx = x + dx;
        const by = y + dy;
        const bz = z + dz;
        if (world.get(bx, by, bz) === STONE) world.putRaw(bx, by, bz, ore);
      }
    }
  }
}

/** A trunk of bark with a rounded canopy that thins at the top. */
function growTree(world, rng, x, y, z) {
  const height = range(rng, 4, 6);
  for (let i = 0; i < height; i += 1) world.putRaw(x, y + i, z, LOG);
  const top = y + height;
  for (let dy = -1; dy <= 2; dy += 1) {
    const r = dy <= 0 ? 2 : dy === 1 ? 2 : 1;
    for (let dz = -r; dz <= r; dz += 1) {
      for (let dx = -r; dx <= r; dx += 1) {
        if (dx === 0 && dz === 0 && dy < 2) continue;
        if (Math.abs(dx) === r && Math.abs(dz) === r && hash3(x + dx, top + dy, z + dz, 3) < 0.45) continue;
        if (world.get(x + dx, top + dy, z + dz) === 0) world.putRaw(x + dx, top + dy, z + dz, LEAVES);
      }
    }
  }
  world.putRaw(x, top, z, LEAVES);
}

/** A shallow pool: the middle of a grass island dips a block or two and fills with water. */
function makePond(world, rng, columns, radius) {
  const pick = columns[Math.floor(rng() * columns.length)];
  if (!pick || pick.cap !== GRASS) return;
  const cx = pick.x;
  const cz = pick.z;
  const level = pick.top - 1;
  for (let dz = -3; dz <= 3; dz += 1) {
    for (let dx = -3; dx <= 3; dx += 1) {
      const d = Math.hypot(dx, dz);
      if (d > 2.7) continue;
      const x = cx + dx;
      const z = cz + dz;
      for (let y = level + 1; y <= level + 3; y += 1) world.putRaw(x, y, z, 0);
      if (d < 2.1) world.putRaw(x, level, z, WATER);
      else if (world.get(x, level, z) === 0) world.putRaw(x, level, z, SAND);
    }
  }
}

/** A long, three-wide sky-bridge with gaps to jump and supports hanging under it. */
function buildBridge(world, rng, ax, az, bx, bz, baseY) {
  const dist = Math.hypot(bx - ax, bz - az);
  const steps = Math.ceil(dist * 1.5);
  const nx = (bx - ax) / dist;
  const nz = (bz - az) / dist;
  const px = -nz;
  const pz = nx;
  let gapLeft = 0;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const cx = Math.round(ax + (bx - ax) * t + (hash3(i, 1, 7, 2) - 0.5) * 0);
    const cz = Math.round(az + (bz - az) * t);
    const y = Math.round(baseY + Math.sin(t * Math.PI * 2.2) * 1.6);
    if (gapLeft > 0) {
      gapLeft -= 1;
      continue;
    }
    if (i > 6 && i < steps - 6 && hash3(i, 3, 1, 11) < 0.055) {
      gapLeft = range(rng, 1, 3);
      continue;
    }
    for (let w = -1; w <= 1; w += 1) {
      const x = Math.round(cx + px * w);
      const z = Math.round(cz + pz * w);
      if (world.get(x, y, z) === 0) world.putRaw(x, y, z, STONE);
      if (hash3(x, y, z, 17) < 0.14 && world.get(x, y + 1, z) === 0) world.putRaw(x, y + 1, z, SAND);
    }
    if (i % 9 === 0) {
      const drop = range(rng, 2, 4);
      for (let k = 1; k <= drop; k += 1) if (world.get(cx, y - k, cz) === 0) world.putRaw(cx, y - k, cz, STONE);
    }
  }
}

/**
 * Dress the islands' bellies: mossy vines hang from the rim and the odd pale stone tooth, so
 * a flipped player sees more than a smooth grey ceiling.
 */
function dressBelly(world, islands) {
  for (const island of islands) {
    for (const col of island.columns) {
      if (hash3(col.x, col.bot, col.z, 221) >= 0.06) continue;
      const len = 1 + Math.floor(hash3(col.x, 7, col.z, 222) * 4);
      for (let k = 1; k <= len; k += 1) {
        if (world.get(col.x, col.bot - k, col.z) !== 0) break;
        world.putRaw(col.x, col.bot - k, col.z, LEAVES);
      }
    }
  }
}

/** The highest solid block in a vertical band, or -1. */
function highestInBand(world, x, z, lo, hi) {
  for (let y = Math.min(hi, WORLD.sy - 1); y >= Math.max(0, lo); y -= 1) {
    if (world.isSolid(x, y, z)) return y;
  }
  return -1;
}

/** The lowest solid block in a vertical band, or -1 (the belly of an island). */
function lowestInBand(world, x, z, lo, hi) {
  for (let y = Math.max(0, lo); y <= Math.min(hi, WORLD.sy - 1); y += 1) {
    if (world.isSolid(x, y, z)) return y;
  }
  return -1;
}

/** Empty a box of air, so a built structure never grows through a tree or a pond. */
function clearAir(world, x0, y0, z0, x1, y1, z1) {
  for (let y = y0; y <= y1; y += 1) {
    for (let z = z0; z <= z1; z += 1) {
      for (let x = x0; x <= x1; x += 1) world.putRaw(x, y, z, 0);
    }
  }
}

/**
 * The Sky Core altar: a broad stone court, an octagonal plinth, a short obelisk and four
 * violet torches, with the core itself floating just above the spire. The tower is world
 * geometry; the pulsing core is drawn by the renderer so it can grow with each stage.
 */
function buildSkyCoreAltar(world, spawnX, spawnZ, spawnY) {
  const ax = spawnX + 8;
  const az = spawnZ - 5;
  const found = highestInBand(world, ax, az, spawnY - 10, spawnY + 3);
  const base = found < 0 ? spawnY - 1 : found;
  // A level court: fill any hollows and clear the air over them.
  for (let dz = -4; dz <= 4; dz += 1) {
    for (let dx = -4; dx <= 4; dx += 1) {
      for (let y = base + 1; y <= base + 13; y += 1) world.putRaw(ax + dx, y, az + dz, 0);
      for (let y = base; y >= base - 3; y -= 1) {
        if (!world.isSolid(ax + dx, y, az + dz)) world.putRaw(ax + dx, y, az + dz, STONE);
      }
    }
  }
  // The court floor: stone with a violet inlay pointing at the spawn pad.
  for (let dz = -4; dz <= 4; dz += 1) {
    for (let dx = -4; dx <= 4; dx += 1) {
      const edge = Math.max(Math.abs(dx), Math.abs(dz)) === 4;
      if (edge) world.putRaw(ax + dx, base + 1, az + dz, STONE);
      else if (dx === 0 && dz > -3 && dz < 2) world.putRaw(ax + dx, base + 1, az + dz, GRAVITITE_ORE);
      else world.putRaw(ax + dx, base + 1, az + dz, (dx + dz) % 3 === 0 ? PLANKS : STONE);
    }
  }
  // Three narrowing steps and the obelisk.
  for (let dz = -2; dz <= 2; dz += 1) {
    for (let dx = -2; dx <= 2; dx += 1) world.putRaw(ax + dx, base + 2, az + dz, STONE);
  }
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dx = -1; dx <= 1; dx += 1) world.putRaw(ax + dx, base + 3, az + dz, PLANKS);
  }
  world.putRaw(ax, base + 4, az, STONE);
  world.putRaw(ax, base + 5, az, PLANKS);
  // Four braziers around the plinth.
  for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
    world.putRaw(ax + dx, base + 2, az + dz, STONE);
    world.putRaw(ax + dx, base + 3, az + dz, SHARD_TORCH);
  }
  return {
    x: ax + 0.5,
    y: base + 1.05,
    z: az + 0.5,
    groundY: base,
    coreY: base + 6.5,
  };
}

/**
 * The Underside Garden, built into the hub island's belly: a plank walkway along the
 * ceiling, hanging vines and violet torches, a trail of loose shards that only exists under
 * the island, and a small inverted Drift shrine at the far end. Reached only by flipping.
 */
function buildUndersideGarden(world, rng, spawnX, spawnZ, spawnY) {
  let ceiling = -1;
  for (let y = spawnY - 3; y >= spawnY - 26; y -= 1) {
    if (world.isSolid(spawnX, y, spawnZ)) ceiling = y;
    else if (ceiling > 0) break;
  }
  if (ceiling < 0) return null;
  const z0 = spawnZ + 1;
  const z1 = Math.min(WORLD.sz - 8, spawnZ + 10);
  const trail = [];
  for (let z = z0; z <= z1; z += 1) {
    for (let dx = -3; dx <= 3; dx += 1) {
      const x = spawnX + dx;
      // The island's belly, never a block buried inside it.
      const belly = lowestInBand(world, x, z, ceiling - 4, ceiling + 4);
      if (belly < 0) continue;
      const isWalk = Math.abs(dx) <= 2;
      if (isWalk) world.putRaw(x, belly, z, PLANKS);
      else if (Math.abs(dx) <= 4 && hash3(x, belly, z, 168) < 0.16) {
        world.putRaw(x, belly, z, GRAVITITE_ORE);
      }
      // Vines hang below the belly at the garden's edges, below the walkway plane.
      if (Math.abs(dx) === 4 && (z - z0) % 2 === 0) {
        const len = 1 + Math.floor(hash3(x, belly, z, 171) * 3);
        for (let k = 1; k <= len; k += 1) {
          if (world.get(x, belly - k, z) === 0) world.putRaw(x, belly - k, z, LEAVES);
        }
      }
      if (Math.abs(dx) === 3 && (z - z0) % 3 === 1 && world.get(x, belly - 1, z) === 0) {
        world.putRaw(x, belly - 1, z, SHARD_TORCH);
      }
    }
    trail.push({
      x: spawnX + 0.5 + Math.sin((z - z0) * 0.9) * 0.65,
      y: ceiling - 1.35,
      z: z + 0.5,
    });
  }
  // The inverted shrine: a stair of stone hanging down to a small violet-lit landing.
  const ix = spawnX + 1;
  const iz = z1;
  const iy = lowestInBand(world, ix, iz, ceiling - 3, ceiling + 3);
  if (iy > 0) {
    for (let k = 1; k <= 4; k += 1) world.putRaw(ix, iy - k, iz, k === 4 ? PLANKS : STONE);
    for (let dz = -1; dz <= 1; dz += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (world.get(ix + dx, iy - 4, iz + dz) === 0) world.putRaw(ix + dx, iy - 4, iz + dz, PLANKS);
      }
    }
    world.putRaw(ix - 2, iy - 4, iz, SHARD_TORCH);
    world.putRaw(ix + 2, iy - 4, iz, SHARD_TORCH);
    // The cache hangs just under the landing, where a flipped player can reach it.
    const cache = {
      name: 'The Underdrift',
      x: ix + 0.5,
      y: iy - 3.8,
      z: iz + 0.5,
      shards: 2,
      pick: 102,
      inverted: true,
    };
    return { ceiling, trail, cache, x: ix + 0.5, y: iy, z: iz + 0.5 };
  }
  return { ceiling, trail, cache: null, x: spawnX + 0.5, y: ceiling, z: spawnZ + 5 };
}

/**
 * A ruined Drift: a broken square tower with a doorway facing the hub bridge, a flagged
 * floor, two exposed Gravitite blocks and a loot cache on the inner plinth. Three of these
 * are the reason to follow a bridge.
 */
function buildDriftRuin(world, cx, cz, gy, name, facing) {
  const top = gy + 1;
  clearAir(world, cx - 4, top, cz - 4, cx + 4, top + 9, cz + 4);
  for (let dz = -3; dz <= 3; dz += 1) {
    for (let dx = -3; dx <= 3; dx += 1) {
      // A floor of cracked flagstones over solid rock.
      for (let y = top - 2; y >= top - 4; y -= 1) {
        if (!world.isSolid(cx + dx, y, cz + dz)) world.putRaw(cx + dx, y, cz + dz, STONE);
      }
      world.putRaw(cx + dx, top, cz + dz, (dx + dz) % 4 === 0 ? PLANKS : STONE);
      const edge = Math.max(Math.abs(dx), Math.abs(dz)) === 3;
      if (!edge) continue;
      // A low broken wall with a doorway on the hub side.
      const door = facing[0] * dx + facing[1] * dz > 1.2;
      if (door) continue;
      const height = 1 + Math.floor(hash3(cx + dx, top, cz + dz, 185) * 2);
      for (let k = 1; k <= height; k += 1) {
        if (hash3(cx + dx, top + k, cz + dz, 186) < 0.16) continue;
        world.putRaw(cx + dx, top + k, cz + dz, k === height ? STONE : PLANKS);
      }
    }
  }
  // A back tower, taller than the walls, carrying a violet beacon visible from the bridge.
  for (let k = 1; k <= 5; k += 1) world.putRaw(cx - 2, top + k, cz - 2, k === 5 ? PLANKS : STONE);
  world.putRaw(cx - 2, top + 6, cz - 2, SHARD_TORCH);
  // The inner plinth and two violet seams left for the player's pick.
  for (let dz = -1; dz <= 1; dz += 1) {
    for (let dx = -1; dx <= 1; dx += 1) world.putRaw(cx + dx, top + 1, cz + dz, STONE);
  }
  world.putRaw(cx + 2, top + 1, cz - 2, GRAVITITE_ORE);
  world.putRaw(cx + 2, top + 2, cz - 2, GRAVITITE_ORE);
  world.putRaw(cx - 2, top + 1, cz + 2, GRAVITITE_ORE);
  return {
    name,
    x: cx + 0.5,
    y: top + 1,
    z: cz + 0.5,
    cache: { name: `${name} cache`, x: cx + 0.5, y: top + 2.3, z: cz + 0.5, shards: 2, pick: 102 },
  };
}

/** A small mirror isle above the hub, its belly drawn out into long stone teeth. */
function buildMirrorIsle(world, rng, x, y, z) {
  const columns = carveIsland(world, rng, x, y, z, 7, 6, 'grass');
  for (const col of columns) {
    if (Math.hypot(col.x - x, col.z - z) > 5) continue;
    const len = 1 + Math.floor(hash3(col.x, col.bot, col.z, 191) * 3);
    for (let k = 1; k <= len; k += 1) {
      if (world.get(col.x, col.bot - k, col.z) === 0) world.putRaw(col.x, col.bot - k, col.z, STONE);
    }
    if (hash3(col.x, 1, col.z, 192) < 0.36 && world.get(col.x, col.bot - 1, col.z) === 0) {
      world.putRaw(col.x, col.bot - 1, col.z, LEAVES);
    }
  }
  return columns;
}

/**
 * Generate the whole archipelago into `world`. Returns the surface samples, the spawn
 * point, the Sky Core altar, the Underside Garden and the named Drift ruins, and leaves
 * every touched render column dirty for the first mesh pass.
 */
export function generateWorld(world, seed) {
  const rng = makeRng(seed ^ 0x9e3779b9);
  const surfaces = [];
  const islands = [];
  let hubSurface = CLUSTERS[0].main;

  for (let i = 0; i < CLUSTERS.length; i += 1) {
    const c = CLUSTERS[i];
    const style = i === 2 ? 'sand' : i === 3 ? 'rime' : 'grass';
    const radius = c.radius;
    const main = carveIsland(world, rng, c.x, c.main, c.z, radius, 10 + Math.round(rng() * 3), style);
    islands.push({ columns: main, cx: c.x, cz: c.z, top: c.main });
    if (i === 0) hubSurface = world.topSolid(80, 80);

    // One small isle hanging above the main one and one beneath it: the vertical playground.
    const upX = c.x + Math.round((rng() - 0.5) * 10);
    const upZ = c.z + Math.round((rng() - 0.5) * 10);
    const up = carveIsland(world, rng, upX, c.main + 22 + Math.round(rng() * 5), upZ, 6 + Math.round(rng() * 3), 6, 'grass');
    const downX = c.x + Math.round((rng() - 0.5) * 14);
    const downZ = c.z + Math.round((rng() - 0.5) * 14);
    const down = carveIsland(world, rng, downX, c.main - 24 - Math.round(rng() * 5), downZ, 7 + Math.round(rng() * 4), 7, i === 3 ? 'rime' : 'grass');
    islands.push({ columns: up, cx: upX, cz: upZ, top: c.main + 22 });
    islands.push({ columns: down, cx: downX, cz: downZ, top: c.main - 24 });

    // The hub gets one more isle above so its spawn view has sky above and below.
    if (i === 0) {
      carveIsland(world, rng, c.x + 16, c.main + 28, c.z - 12, 5, 5, 'grass');
    }
  }

  for (const b of BRIDGES) {
    const a = CLUSTERS[b.from];
    const c = CLUSTERS[b.to];
    buildBridge(world, rng, a.x, a.z, c.x, c.z, (a.main + c.main) / 2 + b.lift);
  }

  // Vines and teeth under the islands, then ore veins and the exposed gravitite belly seams.
  dressBelly(world, islands);
  for (const island of islands) {
    const stoneCells = island.columns;
    const count = Math.max(4, Math.round(stoneCells.length / 130));
    for (let v = 0; v < count; v += 1) {
      const col = stoneCells[Math.floor(rng() * stoneCells.length)];
      if (!col) continue;
      const depth = col.top - col.bot;
      const y = col.bot + 2 + Math.floor(rng() * Math.max(1, depth - 3));
      vein(world, rng, col.x, y, col.z, rng() < 0.55 ? COAL_ORE : IRON_ORE, 1.8);
    }
    for (let v = 0; v < Math.max(2, Math.round(count / 3)); v += 1) {
      const col = stoneCells[Math.floor(rng() * stoneCells.length)];
      if (!col) continue;
      const y = col.bot + 2 + Math.floor(rng() * Math.max(1, (col.top - col.bot) * 0.5));
      vein(world, rng, col.x, y, col.z, GOLD_ORE, 1.7);
    }
    for (let v = 0; v < Math.max(1, Math.round(count / 5)); v += 1) {
      const col = stoneCells[Math.floor(rng() * stoneCells.length)];
      if (!col) continue;
      const y = col.bot + 2 + Math.floor(rng() * Math.max(1, (col.top - col.bot) * 0.35));
      vein(world, rng, col.x, y, col.z, DIAMOND_ORE, 1.6);
    }
    // Gravitite: a violet seam along the underside, plus a few pockets just inside it.
    for (const col of stoneCells) {
      for (let y = col.bot; y <= col.bot + 1; y += 1) {
        if (world.get(col.x, y, col.z) === STONE && hash3(col.x, y, col.z, 41) < 0.17) {
          world.putRaw(col.x, y, col.z, GRAVITITE_ORE);
          if (hash3(col.x, y + 1, col.z, 43) < 0.5) world.putRaw(col.x, y + 1, col.z, GRAVITITE_ORE);
        }
      }
      if (hash3(col.x, col.bot, col.z, 47) < 0.1) {
        vein(world, rng, col.x, col.bot + 2, col.z, GRAVITITE_ORE, 2.1);
      }
    }
  }

  // Trees and ponds, on grass only, kept clear of the spawn pad and of each other.
  const treeSpots = [];
  for (const island of islands) {
    const trees = Math.round(island.columns.length / 90);
    for (let t = 0; t < trees; t += 1) {
      const col = island.columns[Math.floor(rng() * island.columns.length)];
      if (!col || col.cap !== GRASS) continue;
      if (col.x === 80 && col.z === 80) continue;
      if (treeSpots.some((p) => Math.hypot(p[0] - col.x, p[1] - col.z) < 3)) continue;
      growTree(world, rng, col.x, col.top + 1, col.z);
      treeSpots.push([col.x, col.z]);
    }
    if (rng() < 0.55 && island.columns.length > 100) makePond(world, rng, island.columns, 3);
  }

  // Surface samples for mobs and for the spawn point.
  for (const island of islands) {
    for (let i = 0; i < island.columns.length; i += 7) {
      const col = island.columns[i];
      const top = world.topSolid(col.x, col.z);
      if (top < 0) continue;
      const id = world.get(col.x, top, col.z);
      if (id === GRASS || id === SAND || id === SNOW) surfaces.push({ x: col.x + 0.5, y: top + 1, z: col.z + 0.5 });
    }
  }

  const spawnX = 80;
  const spawnZ = 80;
  // Spawn on the hub's main isle, even though isles hang above and below it.
  const spawnY = (hubSurface >= 0 ? hubSurface : world.topSolid(spawnX, spawnZ)) + 1;
  // Flatten a small landing pad so the first frame is always standable.
  for (let dz = -2; dz <= 2; dz += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      for (let y = spawnY; y < spawnY + 4; y += 1) world.putRaw(spawnX + dx, y, spawnZ + dz, 0);
      if (world.get(spawnX + dx, spawnY - 1, spawnZ + dz) === 0) world.putRaw(spawnX + dx, spawnY - 1, spawnZ + dz, GRASS);
    }
  }

  // A tree beside the landing pad, and a violet seam just under it: the twist is a few
  // swings and one keypress away from the first spawn.
  const treeX = spawnX + 5;
  const treeZ = spawnZ + 3;
  const treeTop = world.topSolid(treeX, treeZ);
  if (treeTop >= 0) growTree(world, rng, treeX, treeTop + 1, treeZ);
  for (let dz = -2; dz <= 2; dz += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      const y = spawnY - 3;
      if (world.get(spawnX + dx, y, spawnZ + dz) === STONE && (dx + dz) % 2 === 0) {
        world.putRaw(spawnX + dx, y, spawnZ + dz, GRAVITITE_ORE);
      }
    }
  }

  // The Sky Core's altar on the spawn isle, and the mirror isle that hangs above it.
  const altar = buildSkyCoreAltar(world, spawnX, spawnZ, spawnY);
  buildMirrorIsle(world, rng, spawnX - 20, spawnY + 21, spawnZ - 22);

  // The Underside Garden: ceiling walkway, vines, shard trail and inverted shrine.
  const underside = buildUndersideGarden(world, rng, spawnX, spawnZ, spawnY);

  // Three named Drift ruins, one on each outer cluster a hub bridge reaches, each with
  // a loot cache. They sit on the hub-facing edge, so the bridge lands at a place.
  const ruins = [];
  const caches = [];
  for (let i = 0; i < 3; i += 1) {
    const c = CLUSTERS[i + 1];
    const dx = CLUSTERS[0].x - c.x;
    const dz = CLUSTERS[0].z - c.z;
    const len = Math.hypot(dx, dz) || 1;
    const facing = [dx / len, dz / len];
    const rx = c.x + Math.round(facing[0] * 7);
    const rz = c.z + Math.round(facing[1] * 7);
    const gy = highestInBand(world, rx, rz, c.main - 8, c.main + 12);
    if (gy < 0) continue;
    const ruin = buildDriftRuin(world, rx, rz, gy, DRIFT_NAMES[i], facing);
    ruins.push(ruin);
    caches.push(ruin.cache);
  }
  if (underside?.cache) {
    caches.push(underside.cache);
    ruins.push({
      name: underside.cache.name,
      x: underside.cache.x,
      y: underside.cache.y,
      z: underside.cache.z,
      inverted: true,
    });
  }

  return {
    spawn: { x: spawnX + 0.5, y: spawnY + 0.05, z: spawnZ + 0.5 },
    surfaces,
    clusters: CLUSTERS,
    altar,
    underside,
    ruins,
    caches,
  };
}
