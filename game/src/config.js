// Every tuning number of OVERUNDER in one place: the sky-world's size, the block and item
// catalogue, the recipes, the player's body, the day clock and the gravity twist.
//
// Lengths are in blocks, times in seconds, and the world's y axis points up. The game's
// one rule: the player's own gravity has a sign, and `G` flips it.

export const STEP = 1 / 60;

/** The sky-world is a box of air with islands hung in it: 160 x 112 x 160 blocks. */
export const WORLD = { sx: 160, sy: 112, sz: 160 };

/** A rendering chunk is one 16 x 16 column of the whole world height. */
export const CHUNK = 16;

/** The islands' clusters: columns of stacked isles the player can fall up through. */
export const CLUSTER_GRID = 2;
export const CLUSTER_CELL = 62;
export const ISLANDS_PER_CLUSTER = [2, 4];

export const DAY_LENGTH = 300;
/** The sky pushes back here; flipping this high auto-reverts, so nobody is stuck in orbit. */
export const SKY_CEILING = 101;
export const VOID_DEATH_Y = 2;

export const AIR = 0;
export const GRASS = 1;
export const DIRT = 2;
export const STONE = 3;
export const SAND = 4;
export const WATER = 5;
export const LOG = 6;
export const LEAVES = 7;
export const COAL_ORE = 8;
export const IRON_ORE = 9;
export const GOLD_ORE = 10;
export const DIAMOND_ORE = 11;
export const GRAVITITE_ORE = 12;
export const PLANKS = 13;
export const TORCH = 14;
export const SNOW = 15;
export const SHARD_TORCH = 16;

/**
 * The block catalogue. `tiles` names the atlas tile for the top, side and bottom faces;
 * `solid` blocks movement, `opaque` hides the neighbour's face, `hardness` is seconds of
 * mining by hand, and `drop` is what the block leaves in the pack.
 */
export const BLOCKS = [
  null,
  { id: GRASS, name: 'Turf', tiles: [0, 1, 2], solid: true, opaque: true, hardness: 0.5, drop: DIRT },
  { id: DIRT, name: 'Loam', tiles: [2, 2, 2], solid: true, opaque: true, hardness: 0.45, drop: DIRT },
  { id: STONE, name: 'Stone', tiles: [3, 3, 3], solid: true, opaque: true, hardness: 1.35, drop: STONE },
  { id: SAND, name: 'Sand', tiles: [4, 4, 4], solid: true, opaque: true, hardness: 0.4, drop: SAND },
  { id: WATER, name: 'Water', tiles: [5, 5, 5], solid: false, opaque: false, liquid: true, hardness: 0, drop: 0 },
  { id: LOG, name: 'Bark', tiles: [7, 6, 7], solid: true, opaque: true, hardness: 0.8, drop: LOG },
  { id: LEAVES, name: 'Canopy', tiles: [8, 8, 8], solid: true, opaque: true, hardness: 0.25, drop: 0 },
  { id: COAL_ORE, name: 'Coal Vein', tiles: [9, 9, 9], solid: true, opaque: true, hardness: 1.8, drop: 107 },
  { id: IRON_ORE, name: 'Iron Vein', tiles: [10, 10, 10], solid: true, opaque: true, hardness: 2.1, drop: 108 },
  { id: GOLD_ORE, name: 'Sunmetal Vein', tiles: [11, 11, 11], solid: true, opaque: true, hardness: 2.4, drop: 109 },
  { id: DIAMOND_ORE, name: 'Prism Vein', tiles: [12, 12, 12], solid: true, opaque: true, hardness: 2.8, drop: 110 },
  { id: GRAVITITE_ORE, name: 'Gravitite Ore', tiles: [13, 13, 13], solid: true, opaque: true, hardness: 1.1, drop: 100, ore: true },
  { id: PLANKS, name: 'Planks', tiles: [14, 14, 14], solid: true, opaque: true, hardness: 0.6, drop: PLANKS },
  { id: TORCH, name: 'Glowtorch', tiles: [15, 15, 15], solid: true, opaque: false, cutout: true, hardness: 0.15, drop: TORCH, light: true },
  { id: SNOW, name: 'Rime', tiles: [16, 16, 16], solid: true, opaque: true, hardness: 0.4, drop: SNOW },
  { id: SHARD_TORCH, name: 'Shard Torch', tiles: [29, 29, 29], solid: true, opaque: false, cutout: true, hardness: 0.15, drop: SHARD_TORCH, light: true, violet: true },
];

/** Items that are not blocks. Ids start at 100 so a block and an item never collide. */
export const ITEMS = {
  100: { id: 100, name: 'Gravitite Shard', tile: 17, shard: true, stack: 64 },
  101: { id: 101, name: 'Stick', tile: 18, stack: 64 },
  102: { id: 102, name: 'Timber Pick', tile: 19, tool: 2, damage: 3, stack: 1 },
  103: { id: 103, name: 'Stone Pick', tile: 20, tool: 3, damage: 4, stack: 1 },
  104: { id: 104, name: 'Iron Pick', tile: 21, tool: 4.6, damage: 6, stack: 1 },
  105: { id: 105, name: 'Prism Pick', tile: 22, tool: 6.2, damage: 8, stack: 1 },
  106: { id: 106, name: 'Trail Ration', tile: 23, food: 3.5, stack: 16 },
  107: { id: 107, name: 'Coal', tile: 24, stack: 64 },
  108: { id: 108, name: 'Iron Flake', tile: 25, stack: 64 },
  109: { id: 109, name: 'Sunmetal Flake', tile: 26, stack: 64 },
  110: { id: 110, name: 'Prism Shard', tile: 27, stack: 64 },
  111: { id: 111, name: 'Sunmetal Blade', tile: 28, damage: 14, stack: 1 },
  112: { id: 112, name: 'Gravitite Pick', tile: 30, tool: 6.8, damage: 7, magnet: true, stack: 1 },
  113: { id: 113, name: 'Gravity Anchor', tile: 31, anchor: true, stack: 1 },
};

/** The name shown for any stack id, block or item. */
export function itemName(id) {
  if (id >= 100) return ITEMS[id]?.name ?? '?';
  return BLOCKS[id]?.name ?? '?';
}

/** The atlas tile shown for a stack id. */
export function itemTile(id) {
  if (id >= 100) return ITEMS[id]?.tile ?? 0;
  return BLOCKS[id]?.tiles[1] ?? 0;
}

/** Is this stack placeable as a block? */
export function isBlockItem(id) {
  return id > 0 && id < 100;
}

/** The tool strength of a hotbar slot's item (1 is a bare hand). */
export function toolStrength(id) {
  return ITEMS[id]?.tool ?? 1;
}

/** The melee damage of a hotbar slot's item. */
export function attackDamage(id) {
  return ITEMS[id]?.damage ?? 2;
}

/**
 * Shapeless recipes. `in` maps a stack id to how many are consumed; `out` is the result.
 * The crafting panel lists them in this order.
 */
export const RECIPES = [
  { out: PLANKS, count: 4, in: { [LOG]: 1 }, blurb: 'Split bark into boards' },
  { out: 101, count: 4, in: { [PLANKS]: 2 }, blurb: 'Whittle boards into sticks' },
  { out: 102, count: 1, in: { [PLANKS]: 3, 101: 2 }, blurb: 'A pick that bites faster' },
  { out: 103, count: 1, in: { [STONE]: 3, 101: 2 }, blurb: 'A pick that bites faster' },
  { out: 104, count: 1, in: { 108: 3, 101: 2 }, blurb: 'A pick that bites faster' },
  { out: 105, count: 1, in: { 110: 3, 101: 2 }, blurb: 'A pick that bites fastest' },
  { out: 111, count: 1, in: { 109: 2, 101: 1 }, blurb: 'A blade for the night' },
  { out: 106, count: 1, in: { [LEAVES]: 4, 101: 1 }, blurb: 'Packed greens, restores hunger' },
  { out: TORCH, count: 4, in: { 107: 1, 101: 1 }, blurb: 'Light that can be placed' },
  { out: 112, count: 1, in: { 100: 3, 101: 2 }, shard: true, blurb: 'Mines twice as fast, pulls shards in' },
  { out: 113, count: 1, in: { 100: 2, 108: 2 }, shard: true, blurb: 'No flip cooldown, no fall damage' },
  { out: SHARD_TORCH, count: 2, in: { 100: 2, 101: 1 }, shard: true, blurb: 'Violet light; Shades keep away' },
];

/** The player's body and handling. */
export const PLAYER = {
  width: 0.6,
  height: 1.8,
  eye: 1.62,
  walk: 4.9,
  sprint: 7.2,
  jump: 8.2,
  gravity: 26,
  maxFall: 42,
  reach: 5.2,
  maxHealth: 20,
  maxHunger: 10,
};

/** Mobs: the gentle grazers of day and the two things that hunt at night. */
export const MOBS = {
  woolkin: { name: 'Woolkin', health: 14, speed: 2.9, hostile: false, color: 0xd9c9a6, dark: 0xb09a76, height: 1.0, width: 0.8, drop: 106, flee: 6.5, herd: true },
  husk: { name: 'Husk', health: 46, speed: 2.05, hostile: true, brute: true, color: 0x6b7a55, dark: 0x44503a, height: 1.85, width: 0.78, damage: 5, reach: 2.0, knock: 8, drop: 108 },
  shade: { name: 'Shade', health: 22, speed: 3.5, hostile: true, color: 0xb9b3c9, dark: 0x6e6880, height: 1.8, width: 0.65, damage: 3, reach: 1.8, projectile: true, shootEvery: 4.2, drop: 110 },
};

/** The Sky Core's four stages, by shards held. */
export const CORE_STAGES = [0, 4, 8, 12];
export const CORE_STAGE_TEXT = [
  'CORE DORMANT',
  'CORE IGNITES',
  'CORE BLAZES',
  'CORE SINGS',
];

/** Which core stage a shard count has reached (0..3). */
export function coreStageFor(shards) {
  let stage = 0;
  for (let i = 0; i < CORE_STAGES.length; i += 1) if (shards >= CORE_STAGES[i]) stage = i;
  return stage;
}

/** Night waves: the first night sends four hunters, every later night two more. */
export const NIGHT_BASE_HOSTILES = 4;
export const NIGHT_HOSTILES_PER_WAVE = 2;

/** The three named Drift ruins, one on each of the outer clusters the bridges reach. */
export const DRIFT_NAMES = ['Mirrormoor Drift', 'The Spine', 'Hollowgate Drift'];

/** Max concurrent hostiles the `wave`-th night allows. */
export function nightHostileCap(wave) {
  return NIGHT_BASE_HOSTILES + Math.max(0, wave - 1) * NIGHT_HOSTILES_PER_WAVE;
}

/** How many gravitite shards charge the sky core and win the run. */
export const SHARDS_TO_WIN = 12;

/** The localStorage key for the save, and where the seed defaults to. */
export const SAVE_KEY = 'overunder.save.v1';
export const DEFAULT_SEED = 8741;
