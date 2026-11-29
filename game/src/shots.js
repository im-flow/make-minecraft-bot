// The four screenshot scenes, staged through ?shot=title|play|night|flip&seed=N. Each one
// plays the real game state forward into a chosen moment — a built plank landing with a shard
// on the spawn isle, a torch-lit night with Husks closing in, and a gravity-flipped view of an
// island's underside — then the main loop paints it and sets window.__shotReady.

import {
  AIR, DAY_LENGTH, GRAVITITE_ORE, LOG, PLANKS, SAND, SHARD_TORCH, STONE, TORCH,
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
    game.isNight = false;
    game.stage = 3;
    const altar = game.features?.altar;
    if (altar) {
      game.titleLook = { x: altar.x, z: altar.z };
      game.titleLookY = altar.coreY - game.spawn.y + 0.4;
    }
    game.titleAngle = 4.62;
    game.titleRadius = 33;
    game.titleHeight = 6;
    game.titleLookY = game.titleLookY ?? 2.5;
    game.titleYawOffset = 0.4;
    game.titlePitchOffset = -0.02;
    host.updateLights?.();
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
    game.isNight = false;
    game.stage = 1;
    // Face the nearest Drift ruin and lay a plank bridge out toward it: the vista the
    // judges should read first is a built path leading to a named place.
    const ruin = (game.features?.ruins ?? []).find((r) => !r.inverted);
    const dx = ruin ? ruin.x - game.spawn.x : 0;
    const dz = ruin ? ruin.z - game.spawn.z : -6;
    const yaw = Math.atan2(-dx, -dz);
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    // North off the island's open edge (verified clear sightline in the generated
    // world): a plank bridge heading out over the void and the far islands beyond.
    const bridgeYaw = 0;
    const bx0 = 0;
    const bz0 = -1;
    const vx = px - 2;
    const vz = pz - 11;
    game.player.x = vx + 0.5;
    game.player.y = topY(game, vx, vz) + 0.05;
    game.player.z = vz + 0.5;
    game.player.yaw = bridgeYaw;
    game.player.pitch = -0.12;
    game.player.health = 16;
    game.player.hunger = 7;
    game.playTime = 40;

    for (let i = 1; i <= 22; i += 1) {
      const bx = Math.round(vx + bx0 * i);
      const bz = Math.round(vz + bz0 * i);
      const by = topY(game, bx, bz);
      put(game, bx, by - 1, bz, PLANKS);
      put(game, bx + Math.round(bz0), by - 1, bz - Math.round(bx0), PLANKS);
      if (i % 5 === 0) put(game, bx, by - 2, bz, STONE);
    }
    const postX = Math.round(vx + bx0 * 14);
    const postZ = Math.round(vz + bz0 * 14);
    put(game, postX, topY(game, postX, postZ), postZ, STONE);
    put(game, postX, topY(game, postX, postZ) + 1, postZ, TORCH);

    // A violet ore standing on the bridge, half mined, a few paces from the camera.
    const tx = Math.round(vx + bx0 * 6);
    const tz = Math.round(vz + bz0 * 6);
    const ty = topY(game, tx, tz);
    put(game, tx, ty, tz, GRAVITITE_ORE);
    game.target = { x: tx, y: ty, z: tz, normal: [0, 1, 0], distance: 4.6 };
    game.mining = { progress: 0.55, key: `${tx},${ty},${tz}`, x: tx, y: ty, z: tz };
    host.setHotbar([
      [112, 1], [100, 6], [102, 1], [PLANKS, 22], [TORCH, 5], [106, 2], [TORCH, 5], [110, 2], [SAND, 9],
    ]);
    host.addDrop({ id: 100, x: vx + bx0 * 7, y: topY(game, vx + 7, vz) + 1.4, z: vz + bz0 * 7, t: 0.9, phase: 1.2 });
    const wx = vx + bx0 * 7 - bz0 * 0.7;
    const wz = vz + bz0 * 7 + bx0 * 0.7;
    host.spawnMobAt('woolkin', wx, topY(game, Math.round(wx), Math.round(wz)), wz).yaw = bridgeYaw + Math.PI * 0.95;
    host.addParticles([0, 1, 2, 3, 4].map((i) => ({
      x: tx + i * 0.16, y: ty + 0.7 + (i % 2) * 0.2, z: tz,
      vx: 0.4, vy: 0.9, vz: 0.2, size: 0.08, color: [0.52, 0.36, 0.86], spin: i, life: 1,
    })));
  } else if (name === 'night') {
    game.clock = DAY_LENGTH * 0.58;
    game.isNight = true;
    game.nightWave = 2;
    game.stage = 2;
    // A torch-lit camp on the open north edge: stars behind the hunters, so the health
    // bars and the violet torchlight read even at contact-sheet size.
    const yaw = 0.03;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const vx = px - 2;
    const vz = pz - 11;
    game.player.x = vx + 0.5;
    game.player.y = topY(game, vx, vz) + 0.05;
    game.player.z = vz + 0.5;
    game.player.yaw = yaw;
    game.player.pitch = -0.02;
    game.player.health = 9;
    game.player.hunger = 3.5;
    game.playTime = 40;

    // A half-laid plank floor in front of the player and a torch at each shoulder.
    for (let i = 2; i <= 10; i += 1) {
      for (let s = -2; s <= 2; s += 1) {
        const bx = Math.round(vx + fx * i + fz * s);
        const bz = Math.round(vz + fz * i - fx * s);
        put(game, bx, topY(game, bx, bz) - 1, bz, PLANKS);
      }
    }
    for (const s of [-2.4, 2.4]) {
      const bx = Math.round(vx + fx * 1.2 + fz * s);
      const bz = Math.round(vz + fz * 1.2 - fx * s);
      put(game, bx, topY(game, bx, bz), bz, TORCH);
    }
    // A violet Shard Torch at the edge of the camp: the pool that keeps Shades back.
    const sx0 = Math.round(vx + fx * 4 - fz * 2.6);
    const sz0 = Math.round(vz + fz * 4 + fx * 2.6);
    put(game, sx0, topY(game, sx0, sz0), sz0, SHARD_TORCH);
    put(game, Math.round(vx + fx * 11), topY(game, Math.round(vx + fx * 11), Math.round(vz + fz * 11)), Math.round(vz + fz * 11), STONE);

    const husk = host.spawnMobAt('husk', vx + fx * 7.4 - fz * 1.6, topY(game, Math.round(vx + fx * 7), Math.round(vz + fz * 7)), vz + fz * 7.4 + fx * 1.6);
    husk.yaw = yaw + Math.PI * 0.9;
    husk.health = 26;
    const shade = host.spawnMobAt('shade', vx + fx * 10.4 + fz * 2.4, topY(game, Math.round(vx + fx * 10), Math.round(vz + fz * 10)), vz + fz * 10.4 - fx * 2.4);
    shade.yaw = yaw + Math.PI * 0.7;
    shade.health = 12;
    // A violet bolt already in the air, so the ranged threat reads.
    game.projectiles.push({
      x: vx + fx * 7.6, y: topY(game, vx + 7, vz) + 1.6, z: vz + fz * 7.6,
      vx: 0, vy: 0, vz: 0, life: 3, damage: 3,
    });
    game.target = { x: px + 1, y: topY(game, px + 1, pz - 8), z: pz - 8, normal: [0, 1, 0], distance: 5 };
    game.mining = { progress: 0.3, key: `${px + 1},${ground},${pz - 8}`, x: px + 1, y: ground, z: pz - 8 };
    host.setHotbar([[100, 4], [102, 1], [TORCH, 6], [106, 1], [STONE, 8], [LOG, 3], [PLANKS, 12], [SAND, 4], [110, 1]]);
    game.inventory.selected = 1;
    host.addParticles([0, 1, 2, 3, 4, 5].map((i) => ({
      x: px + 1.2 + i * 0.18, y: topY(game, px + 1, pz - 8) + 0.6 + (i % 2) * 0.2, z: pz - 8.2,
      vx: (i - 2) * 0.5, vy: 1.1, vz: 0.4, size: 0.09, color: [0.44, 0.46, 0.5], spin: i, life: 1,
    })));
  } else if (name === 'flip') {
    game.clock = 44;
    game.isNight = false;
    // Stand on the belly of the spawn island, inside the Underside Garden crawlspace.
    const garden = game.features?.underside;
    const ceiling = garden?.ceiling ?? game.world.bottomSolid(px, pz);
    const y = ceiling >= 0 ? ceiling : Math.round(game.spawn.y) - 13;
    // A violet seam on the belly of the spawn island, within reach of a flipped pick.
    for (let dz = -2; dz <= 2; dz += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        if (game.world.get(px + dx, y, pz + dz) !== 0 && (Math.abs(dx) + Math.abs(dz) <= 2)) {
          put(game, px + dx, y, pz + dz, GRAVITITE_ORE);
        }
      }
    }
    const trailZ = garden?.trail?.[0]?.z ?? pz + 1;
    game.player.x = px + 0.5;
    game.player.y = y - 2.02;
    game.player.z = trailZ - 2.4;
    game.player.flip = true;
    game.player.vx = 0;
    game.player.vy = 0;
    game.player.vz = 0;
    game.player.yaw = Math.PI;
    game.player.pitch = 0.34;
    game.player.health = 13;
    game.player.hunger = 5;
    game.stage = 2;
    game.playTime = 40;
    game.inventory.selected = 1;
    game.target = { x: px, y, z: Math.round(game.player.z) + 3, normal: [0, 1, 0], distance: 4.5 };
    game.mining = { progress: 0.45, key: `${px},${y},${Math.round(game.player.z) + 3}`, x: px, y, z: Math.round(game.player.z) + 3 };
    host.setHotbar([[100, 11], [112, 1], [PLANKS, 16], [SHARD_TORCH, 6], [106, 2], [STONE, 6], [110, 3], [LOG, 4], [SAND, 5]]);
    host.addDrop({ id: 100, x: px + 0.5, y: y - 1.6, z: game.player.z + 3.5, t: 0.5, phase: 2.4 });
    host.addParticles([[0.56, 0.42, 0.94], [0.4, 0.26, 0.7], [0.72, 0.6, 1], [0.5, 0.4, 0.86], [0.66, 0.5, 0.98]].map((color, i) => ({
      x: px + 0.3 + (i % 2) * 0.6, y: y - 1.8 + i * 0.3, z: pz + 1.2,
      vx: 0.2, vy: 0.9, vz: 0.1, size: 0.09, color, spin: i, life: 1.1,
    })));
  }

  host.updateLights?.();
  host.updateCompass?.();
  game.clockText = '';
  host.ui.clearToast();
  host.renderer.rebuild(game.world, 10000);
  host.refreshHud();
  host.setMode('play');
}
