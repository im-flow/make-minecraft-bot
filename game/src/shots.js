// The four screenshot scenes, staged through ?shot=title|play|night|flip&seed=N. Each one
// plays the real game state forward into a chosen moment — a dusk orbit of the Sky Core
// altar, a rebuilt bridge leading to a named Drift, a torch camp with the night's hunters,
// and a walk along the Underside Garden's ceiling — then the boot paints it and sets
// window.__shotReady. `win` is staged for playtest verification only; it is never shipped.

import {
  AIR, DAY_LENGTH, GRAVITITE_ORE, LEAVES, LOG, PLANKS, SAND, SHARD_TORCH, STONE, TORCH,
} from './config.js';

/** Put one block; the world marks the render column for a rebuild. */
function put(game, x, y, z, id) {
  game.world.set(x, y, z, id);
}

/** The walking surface of the spawn island at a column, ignoring isles overhead. */
function topY(game, x, z) {
  const ceiling = Math.round(game.spawn.y) + 2;
  const top = game.world.topSolid(x, z, ceiling);
  return top < 0 ? Math.round(game.spawn.y) : top + 1;
}

/** The highest solid block in a band, or -1. */
function solidInBand(game, x, z, lo, hi) {
  return game.world.topSolid(Math.round(x), z, hi, lo);
}

/** Lay a three-wide plank deck along a line, skipping the blocks already there. */
function deck(game, x0, z0, x1, z1, y, width = 1) {
  const len = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0)));
  const ux = (x1 - x0) / len;
  const uz = (z1 - z0) / len;
  const px = -uz;
  const pz = ux;
  for (let i = 0; i <= len; i += 1) {
    for (let w = -width; w <= width; w += 1) {
      const x = Math.round(x0 + ux * i + px * w);
      const z = Math.round(z0 + uz * i + pz * w);
      if (game.world.isSolid(x, y, z)) continue;
      if (game.world.get(x, y + 1, z) !== AIR) continue;
      put(game, x, y, z, PLANKS);
    }
  }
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
    // Warm dusk, not night: a low sun over the archipelago while the core glows.
    game.clock = 110;
    game.isNight = false;
    game.clockFraction = 110 / DAY_LENGTH;
    game.stage = 3;
    // Clear the sightline from the orbit to the altar, and open the court's roof.
    const altar = game.features?.altar;
    if (altar) {
      const ax = Math.round(altar.x);
      const az = Math.round(altar.z);
      for (let dz = -9; dz <= 9; dz += 1) {
        for (let dx = -9; dx <= 9; dx += 1) {
          for (let y = altar.groundY + 4; y <= altar.groundY + 12; y += 1) put(game, ax + dx, y, az + dz, AIR);
        }
      }
      game.titleLook = { x: altar.x, z: altar.z };
      game.titleLookY = altar.coreY - game.spawn.y + 0.4;
    }
    game.titleAngle = 4.3;
    game.titleRadius = 28;
    game.titleHeight = 10;
    game.titleYawOffset = 0.3;
    game.titlePitchOffset = -0.04;
    host.updateLights();
    host.setMode('title');
    host.refreshHud();
    return;
  }

  host.newGame();
  game.inventory.version += 1;
  const px = Math.round(game.spawn.x);
  const pz = Math.round(game.spawn.z);
  const ground = topY(game, px, pz);

  if (name === 'play') {
    // A rebuilt span on the Mirrormoor bridge: the player's own planks lead to the ruin.
    game.clock = 74;
    game.isNight = false;
    game.clockFraction = 74 / DAY_LENGTH;
    const ruin = game.features.ruins.find((r) => !r.inverted);
    if (ruin) {
      const baseY = Math.round(ruin.y);
      // A true unit vector from the spawn toward the ruin (not divided by the wrong span).
      const dx = ruin.x - game.spawn.x;
      const dz = ruin.z - game.spawn.z;
      const dist = Math.hypot(dx, dz) || 1;
      const ux = dx / dist;
      const uz = dz / dist;
      const px = -uz;
      const pz = ux;
      // Stand sixteen blocks out on the broken bridge, facing the Drift's doorway.
      const pxi = ruin.x - ux * 16;
      const pzi = ruin.z - uz * 16;
      game.player.x = pxi;
      game.player.y = baseY + 0.05;
      game.player.z = pzi;
      game.player.yaw = Math.atan2(-ux, -uz);
      game.player.pitch = -0.12;
      // A rebuilt span: planks underfoot, a broken gap, then the far landing at the door.
      deck(game, pxi - ux * 5, pzi - uz * 5, pxi + ux * 8, pzi + uz * 8, baseY - 1, 1);
      deck(game, pxi + ux * 13, pzi + uz * 13, ruin.x - ux * 3, ruin.z - uz * 3, baseY - 1, 1);
      // Supports dropping from the deck, so it reads as built rather than floating.
      for (let i = 2; i <= 8; i += 3) {
        const sx = Math.round(pxi + ux * i);
        const sz = Math.round(pzi + uz * i);
        for (let k = 1; k <= 3; k += 1) put(game, sx, baseY - 1 - k, sz, LOG);
      }
      // Clear the canopy between the lens and the Drift: its tower, walls and doorway
      // have to read at a glance, so no trunk or leaf sits across the sightline.
      for (let i = 0; i <= 22; i += 1) {
        const cx = Math.round(pxi + ux * i);
        const cz = Math.round(pzi + uz * i);
        for (let ox = -2; ox <= 2; ox += 1) {
          for (let oz = -2; oz <= 2; oz += 1) {
            for (let y = baseY; y <= baseY + 8; y += 1) {
              const b = game.world.get(cx + ox, y, cz + oz);
              if (b === LOG || b === LEAVES) put(game, cx + ox, y, cz + oz, AIR);
            }
          }
        }
      }
      // A violet outcrop on a stone plinth beside the deck, half mined under the crosshair.
      const tx = Math.round(pxi + ux * 6.1 + px * 2.3);
      const tz = Math.round(pzi + uz * 6.1 + pz * 2.3);
      put(game, tx, baseY - 1, tz, STONE);
      put(game, tx, baseY, tz, GRAVITITE_ORE);
      // Aim down the sightline at the seam so the dig ring sits on it.
      const aimX = tx + 0.5;
      const aimY = baseY + 1.0;
      const aimZ = tz + 0.5;
      const eyeY = game.player.y + 1.62;
      game.player.yaw = Math.atan2(-(aimX - game.player.x), -(aimZ - game.player.z));
      game.player.pitch = Math.atan2(aimY - eyeY, Math.hypot(aimX - game.player.x, aimZ - game.player.z));
      game.target = { x: tx, y: baseY, z: tz, normal: [0, 1, 0], distance: 4.8 };
      game.mining = { progress: 0.58, key: `${tx},${baseY},${tz}`, x: tx, y: baseY, z: tz };
      // Its break particles drift beside the seam, never in front of the lens.
      host.addParticles([0, 1, 2, 3, 4].map((i) => ({
        x: tx + 0.25 + (i % 2) * 0.4, y: baseY + 1.15 + i * 0.1, z: tz + 0.4,
        vx: 0.4, vy: 0.7, vz: 0.2, size: 0.07, color: [0.56, 0.4, 0.9], spin: i, life: 1,
      })));
      // A Woolkin on a plank shelf beside the span, facing the player.
      const wx = pxi + ux * 4.8 - px * 2.1;
      const wz = pzi + uz * 4.8 - pz * 2.1;
      for (let ddx = -1; ddx <= 1; ddx += 1) {
        for (let ddz = -1; ddz <= 1; ddz += 1) put(game, Math.round(wx) + ddx, baseY - 1, Math.round(wz) + ddz, PLANKS);
      }
      host.spawnMobAt('woolkin', wx, baseY + 0.05, wz).yaw = game.player.yaw + Math.PI;
      // A shard floating over the gap, far enough to read as a shard rather than a blob.
      host.addDrop({ id: 100, x: pxi + ux * 10.5, y: baseY + 1.7, z: pzi + uz * 10.5, t: 0.7, phase: 1.4 });
      game.inventory.add(100, 5);
      game.stage = 1;
    }
    game.player.health = 16;
    game.player.hunger = 7;
    game.playTime = 40;
    host.setHotbar([
      [112, 1], [102, 1], [PLANKS, 24], [TORCH, 6], [106, 2], [STONE, 14], [100, 5], [110, 2], [LOG, 7],
    ]);
  } else if (name === 'night') {
    game.clock = DAY_LENGTH * 0.58;
    game.isNight = true;
    game.clockFraction = 0.58;
    game.nightWave = 1;
    const altar = game.features.altar;
    const ax = Math.round(altar.x);
    const az = Math.round(altar.z);
    const gy = altar.groundY;
    // A watch-camp due south of the Sky Core: a plank deck and torch posts looking
    // across the court at the dimmed core, with both hunters between us and it.
    const campX = ax;
    const campZ = az + 10;
    const standY = topY(game, campX, campZ);
    // A flat deck at one height: following the hills would raise a plank wall
    // between the camp and the court.
    for (let x = ax - 5; x <= ax + 5; x += 1) {
      for (let z = az + 5; z <= az + 13; z += 1) {
        for (let y = standY; y <= gy + 12; y += 1) put(game, x, y, z, AIR);
        put(game, x, standY - 1, z, PLANKS);
        for (let y = standY - 2; y >= standY - 3; y -= 1) {
          if (!game.world.isSolid(x, y, z)) put(game, x, y, z, PLANKS);
        }
      }
    }
    game.player.x = campX + 0.5;
    game.player.y = standY + 0.05;
    game.player.z = campZ + 0.5;
    game.player.yaw = Math.atan2(-(altar.x - game.player.x), -(altar.z - game.player.z));
    game.player.pitch = 0.13;
    game.player.health = 7;
    game.player.hunger = 3.5;
    game.playTime = 95;
    const fx = -Math.sin(game.player.yaw);
    const fz = -Math.cos(game.player.yaw);
    const rx = -fz;
    const rz = fx;

    // Torch posts at the deck's shoulders, violet torches a step behind them.
    for (const [side, block] of [[-4.2, TORCH], [4.2, TORCH], [-5.2, SHARD_TORCH], [5.2, SHARD_TORCH]]) {
      const lx = Math.round(game.player.x + fx * 2.5 + rx * side);
      const lz = Math.round(game.player.z + fz * 2.5 + rz * side);
      const top = topY(game, lx, lz);
      put(game, lx, top - 1, lz, LOG);
      put(game, lx, top, lz, block);
    }
    game.inventory.add(100, 8);
    game.stage = 2;

    // A Husk and a Shade on the clear court in front of the core, both facing us.
    // Both hunters stand on the open deck in front of the court, not behind its wall,
    // so the brute and the caster read as silhouettes with clear health bars.
    const huskX = ax - 2.7;
    const huskZ = az + 6.1;
    const husk = host.spawnMobAt('husk', huskX, standY + 0.05, huskZ);
    husk.yaw = game.player.yaw + Math.PI;
    husk.health = 30;
    const shadeX = ax + 2.9;
    const shadeZ = az + 5.2;
    const shade = host.spawnMobAt('shade', shadeX, standY + 0.05, shadeZ);
    shade.yaw = game.player.yaw + Math.PI * 0.9;
    shade.health = 8;
    // A violet bolt already in the air, so the ranged threat reads at a glance.
    game.projectiles.push({
      x: ax + 1.5, y: standY + 1.7, z: az + 4.6,
      vx: 0, vy: 0.1, vz: 9, life: 3, damage: 3,
    });
    game.target = null;
    game.mining = null;
    host.setHotbar([[100, 8], [112, 1], [TORCH, 6], [106, 1], [STONE, 8], [LOG, 3], [PLANKS, 12], [SHARD_TORCH, 2], [110, 1]]);
  } else if (name === 'flip') {
    game.clock = 44;
    game.isNight = false;
    game.clockFraction = 44 / DAY_LENGTH;
    const garden = game.features?.underside;
    const ceiling = garden?.ceiling ?? game.world.bottomSolid(px, pz);
    const y = ceiling >= 0 ? ceiling : Math.round(game.spawn.y) - 13;
    // Stand at the garden's mouth, looking along the ceiling walkway to the shrine.
    game.player.x = px + 1.2;
    game.player.y = y - 1.82;
    game.player.z = pz - 1.6;
    game.player.flip = true;
    game.player.vx = 0;
    game.player.vy = 0;
    game.player.vz = 0;
    // Along the ceiling walkway toward the open sky on the garden's west side: the vine
    // curtain stays at the frame's edge and the shard trail leads the eye inward.
    game.player.yaw = Math.PI - 0.35;
    game.player.pitch = 0.02;
    game.player.health = 13;
    game.player.hunger = 5;
    game.playTime = 120;
    game.inventory.add(100, 11);
    game.stage = 3;
    // The trail hugs the ceiling, so it reads as a path under the island, not droppings.
    // Skip the first few beads: a shard a metre from the lens would swamp the frame.
    for (const shard of game.trail) {
      shard.y = y - 0.55;
      if (shard.z < pz + 2.5) shard.taken = true;
    }
    // A violet seam on the belly where the crosshair points, so the dig ring sits on it.
    const seamX = Math.round(px + 2.5);
    const seamZ = Math.round(pz + 5.5);
    put(game, seamX, y, seamZ, GRAVITITE_ORE);
    put(game, seamX + 1, y, seamZ, GRAVITITE_ORE);
    put(game, seamX, y, seamZ + 1, GRAVITITE_ORE);
    put(game, seamX, y + 1, seamZ, GRAVITITE_ORE);
    game.target = { x: seamX, y, z: seamZ, normal: [0, -1, 0], distance: 5.4 };
    game.mining = { progress: 0.62, key: `${seamX},${y},${seamZ}`, x: seamX, y, z: seamZ };
    host.setHotbar([[100, 11], [112, 1], [PLANKS, 16], [SHARD_TORCH, 6], [106, 2], [STONE, 6], [110, 3], [LOG, 4], [SAND, 5]]);
  } else if (name === 'win') {
    game.clock = 74;
    game.inventory.add(100, 12);
    game.stage = 3;
    host.setMode('won');
    host.refreshHud();
    return;
  }

  host.updateLights();
  host.updateCompass();
  game.clockText = '';
  host.ui.clearToast();
  host.renderer.rebuild(game.world, 10000);
  host.refreshHud();
  host.setMode('play');
}
