// OVERUNDER's boot and main loop. A fresh seed builds the archipelago; the title screen shows
// it from a slow orbit; Play drops the player onto the spawn island. Everything the player
// does (mine, place, craft, eat, strike, flip gravity) goes through here, and the world is
// saved to localStorage between visits.

import {
  AIR, BLOCKS, CORE_STAGE_TEXT, DAY_LENGTH, GRAVITITE_ORE, MOBS, PLAYER, SAVE_KEY, SHARDS_TO_WIN,
  STEP, TORCH, WATER, attackDamage, coreStageFor, isBlockItem, itemName, nightHostileCap,
  toolStrength,
} from './config.js';
import { generateWorld } from './worldgen.js';
import { World } from './world.js';
import { Renderer } from './renderer.js';
import { Player, eyePosition, lookDirection, raycastVoxel } from './player.js';
import { Inventory } from './inventory.js';
import { UI } from './ui.js';
import { Sfx } from './audio.js';
import { clockLabel, createClouds, isDaytime, skyState } from './sky.js';
import { damageMob, spawnMob, spawnNightPack, updateMobs } from './mobs.js';
import { makeRng } from './noise.js';
import { stageShot } from './shots.js';

const params = new URLSearchParams(window.location.search);
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const fixedSeed = Number.isInteger(seedParam) ? seedParam : null;
const shot = params.get('shot');

const canvas = document.getElementById('view');
const MAX_HUNGER = PLAYER.maxHunger;

const G = {
  seed: fixedSeed ?? 8741,
  world: null,
  player: null,
  inventory: new Inventory(),
  mobs: [],
  drops: [],
  particles: [],
  clouds: null,
  rng: makeRng(1),
  mode: 'title',
  clock: 42,
  playTime: 0,
  day: 1,
  clockText: 'Daylight',
  mining: null,
  target: null,
  spawn: { x: 80.5, y: 70, z: 80.5 },
  surfaces: [],
  clusters: [],
  features: { altar: null, underside: null, ruins: [], caches: [] },
  caches: [],
  trail: [],
  projectiles: [],
  lights: [],
  openedCaches: new Set(),
  stage: 0,
  nightWave: 0,
  isNight: false,
  clockFraction: 0,
  compass: { name: '—', dist: 0, angle: 0 },
  lightTimer: 0,
  titleLook: null,
  keys: new Set(),
  leftDown: false,
  rightDown: false,
  attackCooldown: 0,
  digSoundTimer: 0,
  saveTimer: 0,
  nightSpawnTimer: 0,
  wasNight: false,
  titleAngle: 0.55,
  camera: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, fov: 1.15 },
  handBob: [0, 0],
  shake: 0,
  eatCooldown: 0,
  hintDone: false,
};

let renderer;
let ui;
let sfx;

/** A compact description of the run, for the pause screen. */
function statsLine() {
  const shards = G.inventory.countOf(100);
  return `${shards} / ${SHARDS_TO_WIN} shards · day ${G.day} · ${Math.floor(G.playTime / 60)}m ${Math.floor(G.playTime % 60)}s · ${G.player.flip ? 'gravity up' : 'gravity down'}`;
}

function setMode(mode) {
  G.mode = mode;
  if (mode === 'title') {
    ui.setScreen('title');
    ui.setLockHint(false);
  } else if (mode === 'play') {
    ui.setScreen('none');
    ui.setContinueAvailable(hasSave());
  } else if (mode === 'paused') {
    ui.setScreen('pause');
    ui.setPauseStats(statsLine());
    ui.setLockHint(false);
  } else if (mode === 'pack') {
    ui.setScreen('pack');
    ui.refreshPack(G.inventory);
    ui.setLockHint(false);
  } else if (mode === 'help') {
    ui.setScreen('help');
    ui.setLockHint(false);
  } else if (mode === 'dead') {
    ui.setScreen('dead');
    ui.setLockHint(false);
  } else if (mode === 'won') {
    ui.setScreen('won');
    ui.setLockHint(false);
  }
}

function clearChunks() {
  renderer.clearChunks();
}

/** Generate (or regenerate) the archipelago and put the player on the spawn pad. */
function buildWorld(seed, saved) {
  G.seed = seed;
  G.rng = makeRng(seed ^ 0x51f15e);
  G.world = new World(seed);
  const generated = generateWorld(G.world, seed);
  G.spawn = generated.spawn;
  G.surfaces = generated.surfaces;
  G.clusters = generated.clusters ?? [];
  G.features = {
    altar: generated.altar ?? null,
    underside: generated.underside ?? null,
    ruins: generated.ruins ?? [],
    caches: generated.caches ?? [],
  };
  const opened = new Set(saved?.openedCaches ?? []);
  G.openedCaches = opened;
  G.caches = G.features.caches.map((cache) => ({ ...cache, opened: opened.has(cache.name) }));
  const taken = new Set(saved?.takenTrail ?? []);
  G.trail = (G.features.underside?.trail ?? []).map((shard) => ({
    ...shard,
    taken: taken.has(`${shard.x.toFixed(2)},${shard.y.toFixed(2)},${shard.z.toFixed(2)}`),
  }));
  G.projectiles = [];
  G.lights = [];
  if (saved?.edits) G.world.applyEdits(saved.edits);
  if (saved?.spawn) G.spawn = saved.spawn;
  clearChunks();
  renderer.buildAll(G.world);
}

/** Start a new run on a new (or the fixed) seed. */
function newGame() {
  const seed = fixedSeed ?? Math.floor(Math.random() * 100000);
  buildWorld(seed, null);
  G.player = new Player(G.spawn);
  G.player.yaw = Math.PI * 0.12;
  G.player.pitch = -0.16;
  G.player.anchor = false;
  G.inventory = new Inventory();
  G.inventory.add(106, 3);
  G.inventory.add(TORCH, 4);
  G.mobs = [];
  G.drops = [];
  G.particles = [];
  G.clock = 42;
  G.playTime = 0;
  G.mining = null;
  G.wasNight = false;
  G.nightSpawnTimer = 0;
  G.saveTimer = 0;
  G.nightWave = 0;
  G.stage = 0;
  G.isNight = false;
  G.projectiles = [];
  G.openedCaches = new Set();
  G.titleLook = null;
  spawnPassiveMobs();
  setMode('play');
  ui.setContinueAvailable(hasSave());
  sfx.ensure();
  sfx.resume();
  requestLock();
  ui.toast('WASD to walk · G flips gravity · aim at a block with the crosshair', 'good');
}

/** A handful of Woolkin grazing on the isles around the spawn. */
function spawnPassiveMobs() {
  const near = G.surfaces
    .map((s) => ({ s, d: Math.hypot(s.x - G.spawn.x, s.z - G.spawn.z) }))
    .filter((e) => e.d > 4 && e.d < 38)
    .sort((a, b) => a.d - b.d)
    .slice(0, 12);
  if (!near.length) return;
  for (let i = 0; i < 5 && near.length; i += 1) {
    const pick = near.splice(Math.floor(G.rng() * near.length), 1)[0].s;
    G.mobs.push(spawnMob('woolkin', pick.x, pick.y + 0.1, pick.z));
  }
}

function respawn() {
  const lost = Math.min(2, G.inventory.countOf(100));
  if (lost) G.inventory.remove(100, lost);
  G.player.x = G.spawn.x;
  G.player.y = G.spawn.y + 0.1;
  G.player.z = G.spawn.z;
  G.player.vx = 0;
  G.player.vy = 0;
  G.player.vz = 0;
  G.player.health = PLAYER.maxHealth;
  G.player.hunger = Math.max(5, G.player.hunger);
  G.player.flip = false;
  G.player.dead = false;
  G.target = null;
  G.mining = null;
  setMode('play');
  requestLock();
  ui.toast(lost ? `The void took ${lost} shard${lost > 1 ? 's' : ''}. Climb again.` : 'Back on the spawn isle. Try again.', 'warn');
}

function dieViaVoid() {
  if (G.mode !== 'play') return;
  G.player.health = 0;
  G.player.vy = 0;
  const lost = Math.min(2, G.inventory.countOf(100));
  if (lost) G.inventory.remove(100, lost);
  sfx.death();
  ui.setDead('You fell out of the sky', lost
    ? `Two shards slipped away into the dark (${lost} lost). Your pack and your islands remain.`
    : 'The dark swallowed you whole. Your pack and your islands remain.');
  setMode('dead');
  document.exitPointerLock?.();
}

function dieToMob(mob) {
  if (G.mode !== 'play') return;
  G.player.health = 0;
  sfx.death();
  ui.setDead(
    mob ? `A ${MOBS[mob.type].name} finished the job` : 'Hunger emptied you out',
    'You wake on the spawn isle with your pack, a little poorer in shards.',
  );
  const lost = Math.min(1, G.inventory.countOf(100));
  if (lost) G.inventory.remove(100, lost);
  setMode('dead');
  document.exitPointerLock?.();
}

function winRun() {
  if (G.mode !== 'play') return;
  sfx.win();
  const minutes = Math.floor(G.playTime / 60);
  const seconds = Math.floor(G.playTime % 60);
  ui.setWon(`The core drinks the last shard after ${minutes}m ${seconds}s on day ${G.day}. The archipelago hums, and every island above you is now a floor.`);
  setMode('won');
  document.exitPointerLock?.();
  try {
    window.localStorage.removeItem(SAVE_KEY);
  } catch {
    // storage can be off; the run simply is not saved
  }
  ui.setContinueAvailable(false);
}

/* --------------------------------------------------------------- save/load */

function saveGame() {
  if (!G.world || !G.player) return;
  const state = {
    v: 1,
    seed: G.seed,
    spawn: G.spawn,
    edits: G.world.serializableEdits(),
    clock: G.clock,
    playTime: G.playTime,
    player: {
      x: G.player.x, y: G.player.y, z: G.player.z,
      yaw: G.player.yaw, pitch: G.player.pitch,
      health: G.player.health, hunger: G.player.hunger, flip: G.player.flip,
    },
    slots: G.inventory.slots,
    selected: G.inventory.selected,
    openedCaches: Array.from(G.openedCaches),
    takenTrail: G.trail.filter((t) => t.taken).map((t) => `${t.x.toFixed(2)},${t.y.toFixed(2)},${t.z.toFixed(2)}`),
  };
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch {
    // A full or blocked localStorage just means no save this time.
  }
}

function readSave() {
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (!state || state.v !== 1 || !Number.isFinite(state.seed)) return null;
    return state;
  } catch {
    return null;
  }
}

function hasSave() {
  return !!readSave();
}

function continueGame() {
  const state = readSave();
  if (!state) {
    newGame();
    return;
  }
  buildWorld(state.seed, state);
  G.player = new Player(state.spawn ?? G.spawn);
  Object.assign(G.player, state.player ?? {});
  G.player.dead = false;
  G.inventory = new Inventory();
  if (Array.isArray(state.slots)) {
    for (let i = 0; i < G.inventory.slots.length && i < state.slots.length; i += 1) {
      const slot = state.slots[i];
      if (slot && Number.isInteger(slot.id) && slot.count > 0) G.inventory.slots[i] = { id: slot.id, count: slot.count };
    }
  }
  G.inventory.selected = Number.isInteger(state.selected) ? state.selected : 0;
  G.inventory.version += 1;
  G.clock = Number.isFinite(state.clock) ? state.clock : 42;
  G.playTime = Number.isFinite(state.playTime) ? state.playTime : 0;
  G.stage = coreStageFor(G.inventory.countOf(100));
  G.player.anchor = G.inventory.hasGear('anchor');
  G.mobs = [];
  G.drops = [];
  G.particles = [];
  G.wasNight = false;
  spawnPassiveMobs();
  setMode('play');
  ui.toast('Welcome back to the sky.', 'good');
  sfx.ensure();
  requestLock();
}

/* --------------------------------------------------------------- actions */

function requestLock() {
  if (!canvas.requestPointerLock) return;
  try {
    const result = canvas.requestPointerLock();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch {
    // Some browsers refuse without a gesture; the click-to-look hint covers it.
  }
}

function pause() {
  if (G.mode !== 'play') return;
  G.leftDown = false;
  G.mining = null;
  setMode('paused');
  saveGame();
  document.exitPointerLock?.();
}

function openPack() {
  if (G.mode !== 'play' && G.mode !== 'pack') return;
  if (G.mode === 'pack') {
    setMode('play');
    requestLock();
    return;
  }
  G.leftDown = false;
  G.mining = null;
  setMode('pack');
  document.exitPointerLock?.();
}

function eatRation() {
  const stack = G.inventory.slots.find((s) => s && (s.id === 106 || s.id === 100));
  const ration = G.inventory.slots.find((s) => s && s.id === 106);
  void stack;
  if (!ration) {
    ui.toast('No rations. Craft them from canopy, or hunt a Woolkin.', 'warn');
    return;
  }
  if (G.player.hunger >= MAX_HUNGER - 0.2) {
    ui.toast('You are not hungry.', 'warn');
    return;
  }
  G.inventory.remove(106, 1);
  G.player.hunger = Math.min(MAX_HUNGER, G.player.hunger + 3.5);
  sfx.eat();
  ui.toast('Trail ration eaten. Hunger restored.', 'good');
}

/** A loose item that drifts, then homes in on the player. */
function spawnPickup(id, x, y, z) {
  G.drops.push({ id, x, y, z, t: 0, phase: Math.random() * Math.PI * 2 });
}

/** Strike whatever mob is under the crosshair, if one is close and in front. */
function attackNearest() {
  if (G.attackCooldown > 0) return false;
  const eye = eyePosition(G.player);
  const dir = lookDirection(G.player);
  let best = null;
  let bestDist = Infinity;
  for (const mob of G.mobs) {
    if (mob.dead) continue;
    const def = MOBS[mob.type];
    const cx = mob.x - eye[0];
    const cy = mob.y + def.height * 0.55 - eye[1];
    const cz = mob.z - eye[2];
    const dist = Math.hypot(cx, cy, cz);
    if (dist > 4.6 || dist < 0.001) continue;
    const dot = (cx * dir[0] + cy * dir[1] + cz * dir[2]) / dist;
    if (dot < 0.9) continue;
    if (dist < bestDist) {
      bestDist = dist;
      best = mob;
    }
  }
  if (!best) return false;
  const damage = attackDamage(G.inventory.selectedId());
  const killed = damageMob(best, damage);
  G.attackCooldown = 0.34;
  sfx.mobHit();
  if (best.type === 'woolkin') alertHerd(best);
  if (killed) {
    const def = MOBS[best.type];
    if (def.drop) spawnPickup(def.drop, best.x, best.y + def.height * 0.55, best.z);
    ui.toast(
      best.type === 'woolkin'
        ? 'Woolkin gave up a Trail Ration.'
        : `${def.name} dropped ${itemName(def.drop)}.`,
      'good',
    );
  }
  return true;
}

function breakBlock(x, y, z) {
  const id = G.world.get(x, y, z);
  const block = BLOCKS[id];
  if (!block) return;
  G.world.set(x, y, z, AIR);
  const color = renderer.particleColors.get(id) ?? [0.7, 0.7, 0.7];
  for (let i = 0; i < 12; i += 1) {
    G.particles.push({
      x: x + 0.5 + (Math.random() - 0.5) * 0.8,
      y: y + 0.5 + (Math.random() - 0.5) * 0.8,
      z: z + 0.5 + (Math.random() - 0.5) * 0.8,
      vx: (Math.random() - 0.5) * 4,
      vy: Math.random() * 3 + 1,
      vz: (Math.random() - 0.5) * 4,
      size: 0.07 + Math.random() * 0.09,
      color,
      spin: Math.random() * Math.PI,
      life: 0.7 + Math.random() * 0.6,
    });
  }
  const kind = id === GRAVITITE_ORE ? 'ore' : id === TORCH ? 'wood' : block.name === 'Stone' ? 'stone' : id === WATER ? 'water' : block.drop === 2 ? 'dirt' : 'wood';
  sfx.dig(kind);

  if (id === GRAVITITE_ORE) {
    spawnPickup(100, x + 0.5, y + 0.6, z + 0.5);
    ui.toast('Gravitite! The shard floats upward — catch it.', 'good');
  } else if (block.drop) {
    const dropId = block.drop;
    if (G.inventory.spaceFor(dropId, 1)) {
      G.inventory.add(dropId, 1);
    } else {
      ui.toast('Your pack is full.', 'warn');
    }
    if (dropId >= 107) ui.toast(`+1 ${itemName(dropId)}`, 'good');
  }
}

function placeBlock() {
  const hit = G.target;
  if (!hit) return;
  const id = G.inventory.selectedId();
  if (!isBlockItem(id)) {
    if (id === 106) eatRation();
    return;
  }
  const x = hit.x + hit.normal[0];
  const y = hit.y + hit.normal[1];
  const z = hit.z + hit.normal[2];
  if (!G.world.inBounds(x, y, z)) return;
  const existing = G.world.get(x, y, z);
  if (existing !== AIR && existing !== WATER) return;
  const [px0, py0, pz0, px1, py1, pz1] = G.player.bounds();
  if (blockInPlayer(x, y, z, px0, py0, pz0, px1, py1, pz1)) return;
  G.world.set(x, y, z, id);
  G.inventory.consumeSelected();
  sfx.place();
}

function blockInPlayer(x, y, z, x0, y0, z0, x1, y1, z1) {
  return x + 1 > x0 && x < x1 && y + 1 > y0 && y < y1 && z + 1 > z0 && z < z1;
}

function updateMining(dt) {
  if (!G.leftDown || G.mode !== 'play') {
    G.mining = null;
    return;
  }
  const hit = G.target;
  if (!hit) {
    G.mining = null;
    return;
  }
  const id = G.world.get(hit.x, hit.y, hit.z);
  const block = BLOCKS[id];
  if (!block) {
    G.mining = null;
    return;
  }
  const key = `${hit.x},${hit.y},${hit.z}`;
  if (!G.mining || G.mining.key !== key) G.mining = { key, progress: 0, x: hit.x, y: hit.y, z: hit.z };
  const strength = Math.max(1, toolStrength(G.inventory.selectedId()));
  const time = Math.max(0.1, block.hardness / strength);
  G.mining.progress += dt / time;
  G.digSoundTimer -= dt;
  if (G.digSoundTimer <= 0) {
    G.digSoundTimer = 0.17;
    const kind = id >= 8 && id <= 12 ? 'ore' : id === 3 ? 'stone' : id === 6 || id === 13 ? 'wood' : id === 4 ? 'sand' : id === 7 ? 'leaves' : 'dirt';
    sfx.dig(kind);
  }
  if (G.mining.progress >= 1) {
    breakBlock(hit.x, hit.y, hit.z);
    G.mining = null;
  }
}

function damagePlayer(amount, mob) {
  if (G.mode !== 'play' || G.player.hurtCooldown > 0) return;
  G.player.health = Math.max(0, G.player.health - amount);
  G.player.hurtCooldown = 0.65;
  G.player.cameraShake = 1;
  ui.flash('damage');
  sfx.hurt();
  if (mob) {
    const dx = G.player.x - mob.x;
    const dz = G.player.z - mob.z;
    const len = Math.hypot(dx, dz) || 1;
    const knock = MOBS[mob.type]?.knock ?? 5;
    G.player.vx += (dx / len) * knock;
    G.player.vz += (dz / len) * knock;
    G.player.vy += 3;
  }
  if (G.player.health <= 0) dieToMob(mob);
}

/* --------------------------------------------------------------- systems */

/** Open a Drift cache when the player is close enough to touch it. */
function updateCaches() {
  for (const cache of G.caches) {
    if (cache.opened) continue;
    const dx = G.player.x - cache.x;
    const dy = G.player.y + 0.9 - cache.y;
    const dz = G.player.z - cache.z;
    if (Math.hypot(dx, dy, dz) > 2.4) continue;
    cache.opened = true;
    G.openedCaches.add(cache.name);
    const shards = cache.shards ?? 2;
    G.inventory.add(100, shards);
    if (cache.pick && G.inventory.spaceFor(cache.pick, 1)) G.inventory.add(cache.pick, 1);
    sfx.loot();
    ui.toast(`${cache.name}: +${shards} shards${cache.pick ? ` · ${itemName(cache.pick)}` : ''}`, 'good');
  }
}

/** The violet shard trail under the hub: collectable only while gravity is flipped. */
function updateTrail() {
  if (!G.player.flip) return;
  for (const shard of G.trail) {
    if (shard.taken) continue;
    const d = Math.hypot(shard.x - G.player.x, shard.y - (G.player.y + 1.3), shard.z - G.player.z);
    if (d > 1.4) continue;
    shard.taken = true;
    G.inventory.add(100, 1);
    sfx.pickup();
    ui.toast('Underside shard collected.', 'good');
  }
}

/** Shade bolts: fly straight, break on stone, and hurt on contact. */
function updateProjectiles(dt) {
  for (const p of G.projectiles) {
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    if (p.life <= 0) continue;
    if (G.world.isSolid(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z))) {
      p.life = 0;
      continue;
    }
    const d = Math.hypot(p.x - G.player.x, p.y - (G.player.y + 0.95), p.z - G.player.z);
    if (d < 0.85) {
      p.life = 0;
      damagePlayer(p.damage, null);
    }
  }
  G.projectiles = G.projectiles.filter((p) => p.life > 0);
}

/** A violet bolt from a Shade, aimed at the player's chest. */
function spawnShadeProjectile(mob, def) {
  const ox = mob.x;
  const oy = mob.y + def.height * 0.62;
  const oz = mob.z;
  const tx = G.player.x;
  const ty = G.player.y + 1.1;
  const tz = G.player.z;
  const len = Math.hypot(tx - ox, ty - oy, tz - oz) || 1;
  G.projectiles.push({
    x: ox, y: oy, z: oz,
    vx: ((tx - ox) / len) * 11,
    vy: ((ty - oy) / len) * 11 + 1.2,
    vz: ((tz - oz) / len) * 11,
    life: 4,
    damage: def.damage ?? 3,
  });
  sfx.shadeShot();
}

/** Torches near the player, rebuilt a few times a second for the shader's light pools. */
function updateLights() {
  G.lights = G.world.collectLights(
    Math.floor(G.player.x), Math.floor(G.player.y), Math.floor(G.player.z), 16,
  );
}

/** Shades will not cross violet torchlight. */
function isRepelled(mob) {
  if (mob.type !== 'shade') return false;
  return G.lights.some((light) => light.violet
    && Math.hypot(light.x - mob.x, light.z - mob.z) < 4.4
    && Math.abs(light.y - mob.y) < 3.2);
}

/** One startled Woolkin sends the whole little herd running. */
function alertHerd(source) {
  for (const mob of G.mobs) {
    if (mob === source || mob.dead || mob.type !== 'woolkin') continue;
    if (Math.hypot(mob.x - source.x, mob.z - source.z) > 9) continue;
    mob.moving = true;
    mob.timer = 2.4;
    mob.wander = Math.atan2(mob.x - G.player.x, mob.z - G.player.z);
  }
}

/** Heading and distance to the nearest Drift (the underside shrine only reads while flipped). */
function updateCompass() {
  let best = null;
  let bestDist = Infinity;
  for (const ruin of G.features.ruins) {
    if (ruin.inverted && !G.player.flip) continue;
    const d = Math.hypot(ruin.x - G.player.x, ruin.z - G.player.z);
    if (d < bestDist) {
      bestDist = d;
      best = ruin;
    }
  }
  if (!best) {
    G.compass = { name: '—', dist: 0, angle: 0 };
    return;
  }
  const dx = best.x - G.player.x;
  const dz = best.z - G.player.z;
  const sin = Math.sin(G.player.yaw);
  const cos = Math.cos(G.player.yaw);
  const right = dx * cos - dz * sin;
  const forward = -dx * sin - dz * cos;
  G.compass = {
    name: best.name ?? 'Drift ruin',
    dist: Math.round(bestDist),
    angle: (Math.atan2(right, forward) * 180) / Math.PI,
  };
}

/* --------------------------------------------------------------- simulation */

function stepPlay(dt) {
  G.playTime += dt;
  G.clock += dt;
  G.attackCooldown = Math.max(0, G.attackCooldown - dt);
  G.eatCooldown = Math.max(0, G.eatCooldown - dt);

  const intent = {
    forward: (G.keys.has('w') ? 1 : 0) - (G.keys.has('s') ? 1 : 0),
    strafe: (G.keys.has('d') ? 1 : 0) - (G.keys.has('a') ? 1 : 0),
    jump: G.keys.has('jump'),
    sprint: G.keys.has('sprint'),
  };
  const eye = eyePosition(G.player);
  const dir = lookDirection(G.player);
  G.player.update(dt, G.world, intent, {
    fall: (damage) => {
      damagePlayer(damage, null);
      ui.toast(`Hard landing: −${damage} life`, 'warn');
    },
    void: dieViaVoid,
    ceiling: () => {
      ui.toast('The sky pushes back — gravity snaps down.', 'warn');
      ui.flash('flip');
    },
  });
  if (G.mode !== 'play') return;

  // Hunger and slow healing.
  const moving = Math.abs(intent.forward) + Math.abs(intent.strafe) > 0;
  G.player.hunger = Math.max(0, G.player.hunger - dt * (moving ? 0.045 : 0.022));
  if (G.player.hunger <= 0) {
    G.player.health = Math.max(0, G.player.health - dt * 0.7);
    if (G.player.health <= 0) {
      dieToMob(null);
      return;
    }
  } else if (G.player.hunger > 6 && G.player.health < PLAYER.maxHealth) {
    G.player.health = Math.min(PLAYER.maxHealth, G.player.health + dt * 0.55);
  }

  // Footsteps.
  if (G.player.walked > (G.footstepAt ?? 0) + 2.1) {
    G.footstepAt = G.player.walked;
    sfx.step();
  }

  G.target = raycastVoxel(G.world, eye, dir, PLAYER.reach);
  updateMining(dt);

  // Mobs.
  const night = !isDaytime(G.clock);
  G.isNight = night;
  G.clockFraction = ((G.clock / DAY_LENGTH) % 1 + 1) % 1;
  G.player.anchor = G.inventory.hasGear('anchor');
  updateMobs(G.mobs, dt, {
    world: G.world,
    player: G.player,
    isNight: night,
    damagePlayer,
    isRepelled,
    alertHerd,
    spawnProjectile: spawnShadeProjectile,
    onKill: () => {},
  });
  if (G.mobs.length > 40) G.mobs = G.mobs.filter((m) => !m.dead || Math.random() < 0.5);
  if (night && !G.wasNight) {
    G.nightWave += 1;
    G.nightSpawnTimer = 0;
    ui.toast(`NIGHT ${G.nightWave}: up to ${nightHostileCap(G.nightWave)} hunters. Hold until dawn.`, 'warn');
    sfx.nightfall();
  }
  if (!night && G.wasNight) ui.toast('Dawn. The night-walkers burn away.', 'good');
  G.wasNight = night;

  if (night) {
    G.nightSpawnTimer -= dt;
    if (G.nightSpawnTimer <= 0) {
      G.nightSpawnTimer = 7;
      spawnNightPack(G.mobs, G.world, G.surfaces, G.player, G.rng, nightHostileCap(Math.max(1, G.nightWave)));
    }
  }

  // A Drift cache, the underside shard trail, Shade bolts and the torchlight pool.
  updateCaches();
  updateTrail();
  updateProjectiles(dt);
  updateCompass();
  G.lightTimer += dt;
  if (G.lightTimer > 0.3) {
    G.lightTimer = 0;
    updateLights();
  }

  // The Sky Core grows as shards are carried back to it.
  const stage = coreStageFor(G.inventory.countOf(100));
  if (stage > G.stage) {
    G.stage = stage;
    ui.toast(`SKY CORE — ${CORE_STAGE_TEXT[stage]}`, 'good');
    sfx.coreStage(stage);
    ui.flash('flip');
  }

  // Loose shards drift upward, then home in. A Gravitite Pick widens the pull.
  const magnet = G.inventory.hasGear('magnet');
  for (const drop of G.drops) {
    drop.t += dt;
    if (drop.t < 1.6) {
      drop.y += dt * 1.5;
      if (magnet) {
        const mx = G.player.x - drop.x;
        const mz = G.player.z - drop.z;
        const md = Math.hypot(mx, mz) || 1;
        if (md < 7) {
          drop.x += (mx / md) * dt * 2.4;
          drop.z += (mz / md) * dt * 2.4;
        }
      }
    } else {
      const dx = G.player.x - drop.x;
      const dy = G.player.y + 0.9 - drop.y;
      const dz = G.player.z - drop.z;
      const dist = Math.hypot(dx, dy, dz) || 1;
      const speed = magnet ? 10 : 6;
      drop.x += (dx / dist) * speed * dt;
      drop.y += (dy / dist) * speed * dt;
      drop.z += (dz / dist) * speed * dt;
      if (dist < (magnet ? 1.6 : 0.9)) {
        drop.collected = true;
        G.inventory.add(drop.id ?? 100, 1);
        sfx.pickup();
        ui.toast(drop.id === 100 || !drop.id ? 'Gravitite shard collected.' : `Collected ${itemName(drop.id)}.`, 'good');
      }
    }
  }
  G.drops = G.drops.filter((d) => !d.collected);

  // Break particles.
  for (const p of G.particles) {
    p.life -= dt;
    p.vy -= 14 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    p.spin += dt * 3;
    if (p.y < 0) p.life = 0;
  }
  G.particles = G.particles.filter((p) => p.life > 0);

  if (G.inventory.countOf(100) >= SHARDS_TO_WIN) winRun();

  // Mouse-held mining keeps going even without a fresh click.
  G.saveTimer += dt;
  if (G.saveTimer > 25) {
    G.saveTimer = 0;
    saveGame();
  }
}

/* --------------------------------------------------------------- rendering */

function updateCamera(dt) {
  const sky = skyState(G.clock);
  G.clockText = clockLabel(G.clock);
  G.day = 1 + Math.floor(G.clock / DAY_LENGTH);
  const cam = G.camera;
  if (G.mode === 'title') {
    G.titleAngle += dt * 0.045;
    const radius = G.titleRadius ?? 34;
    const a = G.titleAngle;
    cam.x = G.spawn.x + Math.cos(a) * radius;
    cam.z = G.spawn.z + Math.sin(a) * radius;
    cam.y = G.spawn.y + (G.titleHeight ?? 2);
    const look = G.titleLook ?? { x: G.spawn.x + 2, z: G.spawn.z - 1 };
    const tx = look.x;
    const tz = look.z;
    const ty = G.spawn.y + (G.titleLookY ?? 1);
    const dx = tx - cam.x;
    const dy = ty - cam.y;
    const dz = tz - cam.z;
    cam.yaw = Math.atan2(-dx, -dz) + (G.titleYawOffset ?? 0.32);
    cam.pitch = Math.atan2(dy, Math.hypot(dx, dz)) + (G.titlePitchOffset ?? 0);
    cam.fov = 1.16;
    return sky;
  }
  const bobSpeed = 9;
  const bobAmount = G.player.onGround ? 0.035 : 0;
  const bob = Math.sin(G.player.walked * bobSpeed) * bobAmount;
  G.handBob = [
    Math.sin(G.player.walked * 4.5) * 0.012,
    Math.abs(Math.cos(G.player.walked * 4.5)) * 0.012 - 0.004,
  ];
  cam.x = G.player.x;
  cam.y = G.player.y + PLAYER.eye + bob;
  cam.z = G.player.z;
  cam.yaw = G.player.yaw;
  cam.pitch = G.player.pitch;
  if (G.player.cameraShake > 0) {
    cam.pitch += (Math.random() - 0.5) * 0.02 * G.player.cameraShake;
    cam.yaw += (Math.random() - 0.5) * 0.02 * G.player.cameraShake;
  }
  const sprinting = G.keys.has('sprint') && G.player.onGround;
  cam.fov = sprinting ? 1.24 : 1.16;
  return sky;
}

function sceneDraw(dt) {
  const sky = updateCamera(dt);
  if (G.mode === 'play' && G.lights.length === 0) updateLights();
  renderer.rebuild(G.world, 3);
  const altar = G.features.altar;
  renderer.render({
    camera: G.camera,
    day: sky,
    world: G.world,
    time: G.playTime + G.clock * 0.35,
    mobs: G.mobs,
    drops: G.drops,
    particles: G.particles,
    clouds: G.clouds.list,
    highlight: G.mode === 'play' ? G.target : null,
    heldId: G.inventory.selectedId(),
    handBob: G.handBob,
    core: altar ? { x: altar.x, y: altar.coreY, z: altar.z, stage: G.stage, night: G.isNight } : null,
    caches: G.caches,
    trail: G.trail,
    projectiles: G.projectiles,
    lights: G.lights,
  });
}

/* --------------------------------------------------------------- the loop */

let last = performance.now();
let accumulator = 0;

function frame(now) {
  requestAnimationFrame(frame);
  // Catch up to wall time on slow frames (a software renderer can drop to a few
  // frames a second) so the world never runs in slow motion; the caps keep a
  // background tab or a long stall from trying to simulate minutes in one frame.
  const raw = Math.min(0.5, (now - last) / 1000);
  last = now;
  const dt = Math.min(raw, 0.05);

  if (G.mode === 'play' || G.mode === 'pack') {
    if (G.mode === 'play') {
      accumulator = Math.min(accumulator + raw, 0.5);
      let steps = 0;
      while (accumulator >= STEP && steps < 30) {
        stepPlay(STEP);
        accumulator -= STEP;
        steps += 1;
      }
    }
  } else {
    accumulator = 0;
  }
  G.clouds.update(dt);
  const night = !isDaytime(G.clock);
  sfx.update(dt, night);
  sceneDraw(dt);
  if (G.mode !== 'title') ui.update(G);
  if (G.mode === 'play' && document.pointerLockElement !== canvas) {
    ui.setLockHint(true);
  } else {
    ui.setLockHint(false);
  }
}

/* --------------------------------------------------------------- input */

window.addEventListener('keydown', (event) => {
  const code = event.code;
  if (code === 'Space' || code.startsWith('Arrow')) event.preventDefault();
  if (event.repeat && code !== 'KeyG') return;
  sfx.ensure();
  sfx.resume();

  if (code === 'KeyW') G.keys.add('w');
  if (code === 'KeyA') G.keys.add('a');
  if (code === 'KeyS') G.keys.add('s');
  if (code === 'KeyD') G.keys.add('d');
  if (code === 'ShiftLeft' || code === 'ShiftRight') G.keys.add('sprint');
  if (code === 'Space') G.keys.add('jump');

  if (code.startsWith('Digit')) {
    const n = Number(code.slice(5));
    if (n >= 1 && n <= 9 && G.mode === 'play') G.inventory.select(n - 1);
  }

  if (code === 'KeyG' && G.mode === 'play') {
    if (G.player.toggleGravity()) {
      sfx.flip();
      ui.flash('flip');
      ui.toast(G.player.flip ? 'GRAVITY INVERTED — you fall upward.' : 'Gravity restored — you fall down.', 'good');
    }
  }
  if (code === 'KeyE') {
    if (G.mode === 'play' || G.mode === 'pack') openPack();
  }
  if (code === 'KeyF' && G.mode === 'play') eatRation();
  if (code === 'Escape') {
    if (G.mode === 'play') pause();
    else if (G.mode === 'pack') {
      setMode('play');
      requestLock();
    } else if (G.mode === 'paused') {
      setMode('play');
      requestLock();
    } else if (G.mode === 'help') {
      setMode(ui.helpReturn ?? 'title');
    }
  }
});

window.addEventListener('keyup', (event) => {
  const code = event.code;
  if (code === 'KeyW') G.keys.delete('w');
  if (code === 'KeyA') G.keys.delete('a');
  if (code === 'KeyS') G.keys.delete('s');
  if (code === 'KeyD') G.keys.delete('d');
  if (code === 'ShiftLeft' || code === 'ShiftRight') G.keys.delete('sprint');
  if (code === 'Space') G.keys.delete('jump');
});

canvas.addEventListener('mousedown', (event) => {
  sfx.ensure();
  sfx.resume();
  if (G.mode !== 'play') return;
  if (document.pointerLockElement !== canvas) {
    requestLock();
    return;
  }
  event.preventDefault();
  if (event.button === 0) {
    if (!attackNearest()) {
      G.leftDown = true;
      G.mining = null;
    }
  } else if (event.button === 2) {
    placeBlock();
  }
});

window.addEventListener('mouseup', (event) => {
  if (event.button === 0) G.leftDown = false;
});

window.addEventListener('mousemove', (event) => {
  if (G.mode !== 'play' || document.pointerLockElement !== canvas) return;
  const sensitivity = 0.0021;
  G.player.yaw -= event.movementX * sensitivity;
  G.player.pitch -= event.movementY * sensitivity;
  G.player.pitch = Math.max(-1.54, Math.min(1.54, G.player.pitch));
});

canvas.addEventListener('contextmenu', (event) => event.preventDefault());

window.addEventListener('wheel', (event) => {
  if (G.mode !== 'play') return;
  event.preventDefault();
  G.inventory.scroll(event.deltaY > 0 ? 1 : -1);
}, { passive: false });

document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement !== canvas && G.mode === 'play' && !G.suppressPause) pause();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && G.mode === 'play') pause();
});

window.addEventListener('beforeunload', () => {
  if (G.mode === 'play' || G.mode === 'paused') saveGame();
});

/* --------------------------------------------------------------- startup */

function boot() {
  renderer = new Renderer(canvas);
  const startSeed = fixedSeed ?? (readSave()?.seed ?? 8741);
  buildWorld(startSeed, null);
  G.player = new Player(G.spawn);
  G.player.yaw = Math.PI * 0.55;
  G.player.pitch = -0.1;
  G.clouds = createClouds(startSeed);
  sfx = new Sfx();
  ui = new UI({
    onPlay: () => newGame(),
    onContinue: () => continueGame(),
    onHelp: (from) => {
      ui.helpReturn = from === 'pause' ? 'paused' : 'title';
      setMode('help');
    },
    onHelpBack: () => {
      setMode(ui.helpReturn === 'paused' ? 'paused' : 'title');
      if (G.mode === 'paused') ui.setPauseStats(statsLine());
    },
    onResume: () => {
      setMode('play');
      requestLock();
    },
    onSaveQuit: () => {
      saveGame();
      setMode('title');
      ui.setContinueAvailable(true);
      document.exitPointerLock?.();
    },
    onRespawn: respawn,
    onRestart: () => newGame(),
    onCraft: (recipe) => {
      if (G.inventory.craft(recipe)) {
        sfx.craft();
        ui.toast(`Crafted ${itemName(recipe.out)}${recipe.count > 1 ? ` ×${recipe.count}` : ''}.`, 'good');
        ui.refreshPack(G.inventory);
      } else {
        ui.toast('You are missing materials for that.', 'warn');
      }
    },
    onPackSlot: (index) => {
      G.inventory.quickMove(index);
      ui.refreshPack(G.inventory);
    },
    onToggleSound: () => {
      sfx.enabled = !sfx.enabled;
      if (sfx.enabled) {
        sfx.ensure();
        sfx.resume();
      }
      ui.setSound(sfx.enabled);
    },
  });
  ui.setAtlas(renderer.atlas.url);
  ui.setSound(true);
  ui.setContinueAvailable(hasSave());

  const host = {
    game: G,
    ui,
    renderer,
    sfx,
    setMode,
    newGame,
    buildWorld,
    placeRaw: (x, y, z, id) => G.world.set(x, y, z, id),
    spawnMobAt: (type, x, y, z) => {
      const mob = spawnMob(type, x, y, z);
      G.mobs.push(mob);
      return mob;
    },
    clearMobs: () => { G.mobs = []; },
    setMobs: (list) => { G.mobs = list; },
    addDrop: (drop) => G.drops.push(drop),
    addParticles: (list) => G.particles.push(...list),
    setHotbar: (items) => {
      G.inventory = new Inventory();
      items.forEach((it, i) => {
        G.inventory.slots[i] = { id: it[0], count: it[1] };
      });
      G.inventory.version += 1;
    },
    refreshHud: () => ui.update(G),
    renderOnce: () => sceneDraw(0),
    updateLights: () => updateLights(),
    updateCompass: () => updateCompass(),
    stats: () => ({ mode: G.mode, camera: { ...G.camera } }),
    setClock: (clock) => {
      G.clock = clock;
      G.isNight = !isDaytime(clock);
      G.clockFraction = ((clock / DAY_LENGTH) % 1 + 1) % 1;
    },
    giveShards: (n) => { G.inventory.add(100, n); G.stage = coreStageFor(G.inventory.countOf(100)); },
    clearSave: () => { try { window.localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ } },
  };
  G.host = host;
  window.__overunder = host;

  if (shot) {
    stageShot(shot, host);
    let painted = 0;
    const paintShot = () => {
      sceneDraw(0);
      ui.update(G);
      painted += 1;
      if (painted < 4) requestAnimationFrame(paintShot);
      else {
        const bootEl = document.getElementById('boot');
        bootEl.classList.add('gone');
        bootEl.style.display = 'none';
        window.__shotReady = true;
      }
    };
    requestAnimationFrame(paintShot);
  } else {
    setMode('title');
    document.getElementById('boot').classList.add('gone');
    requestAnimationFrame((now) => {
      last = now;
      frame(now);
    });
  }
}

boot();
