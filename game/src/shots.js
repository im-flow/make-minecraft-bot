// The four screenshot scenes, staged through ?shot=title|play|night|flip&seed=N. Each one
// plays the real game state forward into a chosen moment — a built plank landing with a shard
// on the spawn isle, a torch-lit night with Husks closing in, and a gravity-flipped view of an
// island's underside — then the main loop paints it and sets window.__shotReady.

import {
  AIR, DAY_LENGTH, GRAVITITE_ORE, LOG, PLANKS, SAND, STONE, TORCH,
} from './config.js';

/** Put one block; the world marks the render column for a rebuild. */
function put(game, x, y, z, id) {
  game.world.set(x, y, z, id);
}

/**
 * The walking surface of the spawn island at a column: the highest solid block below a
 * ceiling just over the spawn pad, so isles hanging overhead are ignored.
 */
function topY(game, x, z) {
  const ceiling = Math.round(game.spawn.y) + 2;
  const top = game.world.topSolid(x, z, ceiling);
  return top < 0 ? Math.round(game.spawn.y) : top + 1;
}

export function stageShot(name, host) {
  const game = host.game;
  // shots.json calls the bookends "start" and "end"; keep those names working too.
  if (name === 'start') name = 'title';
  if (name === 'end') name = 'flip';
  host.clearSave();
  // A staged frame loads no audio and must not pause when pointer lock is absent.
  host.sfx.enabled = false;
  game.suppressPause = true;

  if (name === 'title') {
    game.clock = 74;
    game.titleAngle = 4.62;
    game.titleRadius = 30;
    game.titleHeight = 4;
    game.titleLookY = 2.5;
    game.titleYawOffset = 0.4;
    game.titlePitchOffset = -0.02;
    host.setMode('title');
    return;
  }

  host.newGame();
  game.inventory.version += 1;
  const px = Math.round(game.spawn.x);
  const pz = Math.round(game.spawn.z);
  const ground = topY(game, px, pz);
  // The plank landing follows the island's dome, one block at a time.
  const plank = (x, z) => put(game, x, topY(game, x, z), z, PLANKS);

  if (name === 'play') {
    game.clock = 74;
    game.player.x = game.spawn.x;
    game.player.y = game.spawn.y + 0.05;
    game.player.z = pz + 4;
    game.player.yaw = 0.04;
    game.player.pitch = -0.13;
    game.player.health = 16;
    game.player.hunger = 7;

    // A plank landing, a stone post and two torches — built, not generated.
    for (let x = px - 1; x <= px + 2; x += 1) {
      for (let z = pz - 3; z >= pz - 7; z -= 1) plank(x, z);
    }
    const postY = topY(game, px + 2, pz - 7);
    put(game, px + 2, postY, pz - 7, STONE);
    put(game, px + 2, postY + 1, pz - 7, STONE);
    put(game, px + 2, postY + 2, pz - 7, TORCH);
    put(game, px - 2, topY(game, px - 2, pz - 2), pz - 2, TORCH);
    put(game, px + 3, topY(game, px + 3, pz - 1), pz - 1, TORCH);
    // A block broken out of the turf, walls of loam showing.
    put(game, px - 2, ground, pz, AIR);
    put(game, px - 2, ground - 1, pz, AIR);
    put(game, px - 2, ground - 2, pz, AIR);
    // A sand kerb along one edge of the landing.
    for (let z = pz - 3; z >= pz - 6; z -= 1) put(game, px + 3, topY(game, px + 3, z), z, SAND);

    game.target = { x: px, y: ground, z: pz - 6, normal: [0, 1, 0], distance: 4.2 };
    game.mining = { progress: 0.55, key: `${px},${ground},${pz - 6}`, x: px, y: ground, z: pz - 6 };
    host.setHotbar([
      [100, 6], [102, 1], [PLANKS, 22], [TORCH, 5], [106, 2], [STONE, 14], [110, 2], [LOG, 7], [SAND, 9],
    ]);
    host.addDrop({ id: 100, x: px + 1.5, y: topY(game, px + 1, pz - 5) + 1.4, z: pz - 5.2, t: 0.9, phase: 1.2 });
    host.spawnMobAt('woolkin', px + 5.5, topY(game, px + 5, pz - 6), pz - 6.5).yaw = -Math.PI * 0.35;
    host.spawnMobAt('woolkin', px - 5.5, topY(game, px - 5, pz - 8), pz - 8.5).yaw = Math.PI * 0.4;
    host.addParticles([0, 1, 2, 3, 4].map((i) => ({
      x: px - 2.4 + i * 0.2, y: ground + 0.4, z: pz - 0.4 + i * 0.12,
      vx: 0.5, vy: 0.9, vz: 0.2, size: 0.08, color: [0.46, 0.34, 0.2], spin: i, life: 1,
    })));
  } else if (name === 'night') {
    game.clock = DAY_LENGTH * 0.58;
    game.player.x = game.spawn.x;
    game.player.y = game.spawn.y + 0.05;
    game.player.z = pz + 4.5;
    game.player.yaw = 0.03;
    game.player.pitch = -0.06;
    game.player.health = 9;
    game.player.hunger = 3.5;

    // A little camp: planks, three torches and a stone block half mined.
    for (let x = px - 1; x <= px + 1; x += 1) {
      for (let z = pz - 3; z >= pz - 6; z -= 1) plank(x, z);
    }
    put(game, px - 2, topY(game, px - 2, pz - 2), pz - 2, TORCH);
    put(game, px + 2, topY(game, px + 2, pz - 2), pz - 2, TORCH);
    const plankTop = topY(game, px, pz - 6);
    put(game, px, plankTop + 1, pz - 6, TORCH);
    put(game, px + 1, topY(game, px + 1, pz - 8), pz - 8, STONE);
    put(game, px + 1, topY(game, px + 1, pz - 8) + 1, pz - 8, STONE);
    for (let x = px - 2; x <= px + 2; x += 1) put(game, x, topY(game, x, pz - 9), pz - 9, LOG);

    const husk = host.spawnMobAt('husk', px - 2.2, topY(game, px - 2, pz - 7), pz - 7.2);
    husk.yaw = Math.PI;
    const shade = host.spawnMobAt('shade', px + 2.6, topY(game, px + 2, pz - 9), pz - 9);
    shade.yaw = Math.PI * 0.85;
    game.target = { x: px + 1, y: topY(game, px + 1, pz - 8), z: pz - 8, normal: [0, 1, 0], distance: 5 };
    game.mining = { progress: 0.3, key: `${px + 1},${ground},${pz - 8}`, x: px + 1, y: ground, z: pz - 8 };
    host.setHotbar([[100, 4], [102, 1], [TORCH, 6], [106, 1], [STONE, 8], [LOG, 3], [PLANKS, 12], [SAND, 4], [110, 1]]);
    host.addParticles([0, 1, 2, 3, 4, 5].map((i) => ({
      x: px + 1.2 + i * 0.18, y: topY(game, px + 1, pz - 8) + 0.6 + (i % 2) * 0.2, z: pz - 8.2,
      vx: (i - 2) * 0.5, vy: 1.1, vz: 0.4, size: 0.09, color: [0.44, 0.46, 0.5], spin: i, life: 1,
    })));
  } else if (name === 'flip') {
    game.clock = 44;
    const bottom = game.world.bottomSolid(px, pz);
    const y = bottom >= 0 ? bottom : Math.round(game.spawn.y) - 13;
    // A violet seam on the belly of the spawn island.
    for (let dz = -2; dz <= 2; dz += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        if (game.world.get(px + dx, y, pz + dz) === STONE && (Math.abs(dx) + Math.abs(dz) <= 2)) {
          put(game, px + dx, y, pz + dz, GRAVITITE_ORE);
        }
      }
    }
    game.player.x = px + 7.5;
    game.player.y = y - 4.5;
    game.player.z = pz + 7.5;
    game.player.flip = true;
    game.player.vx = 0;
    game.player.vy = 0;
    game.player.vz = 0;
    game.player.yaw = Math.PI * 0.25;
    game.player.pitch = 0.42;
    game.player.health = 13;
    game.player.hunger = 5;
    game.target = { x: px, y, z: pz + 1, normal: [0, 1, 0], distance: 4.5 };
    game.mining = { progress: 0.45, key: `${px},${y},${pz + 1}`, x: px, y, z: pz + 1 };
    host.setHotbar([[100, 9], [102, 1], [PLANKS, 16], [TORCH, 3], [106, 2], [STONE, 6], [110, 3], [LOG, 4], [SAND, 5]]);
    host.addDrop({ id: 100, x: px + 0.5, y: y - 0.8, z: pz + 1.5, t: 0.5, phase: 2.4 });
    host.addDrop({ id: 100, x: px + 1.8, y: y - 2.2, z: pz + 0.6, t: 1.15, phase: 4.1 });
    host.addParticles([[0.56, 0.42, 0.94], [0.4, 0.26, 0.7], [0.72, 0.6, 1], [0.5, 0.4, 0.86], [0.66, 0.5, 0.98]].map((color, i) => ({
      x: px + 0.3 + (i % 2) * 0.6, y: y - 1.8 + i * 0.3, z: pz + 1.2,
      vx: 0.2, vy: 0.9, vz: 0.1, size: 0.09, color, spin: i, life: 1.1,
    })));
  }

  game.clockText = '';
  host.renderer.rebuild(game.world, 10000);
  host.refreshHud();
  host.setMode('play');
}
