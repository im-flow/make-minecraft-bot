// The island's creatures: gentle Woolkin that graze the sunny isles, and at night the Husks
// and Shades that climb out of the dark and chase the player. Mobs walk the same voxel world
// with a small gravity of their own, jump one block, and keep clear of island edges.

import { MOBS } from './config.js';
import { boxBlocked } from './player.js';

const GRAVITY = 24;

function mobBox(mob) {
  const def = MOBS[mob.type];
  const w = def.width / 2;
  return [mob.x - w, mob.y, mob.z - w, mob.x + w, mob.y + def.height, mob.z + w];
}

function blocked(world, mob) {
  const [x0, y0, z0, x1, y1, z1] = mobBox(mob);
  return boxBlocked(world, x0, y0, z0, x1, y1, z1);
}

/** Is there ground under the next step? Mobs turn away from island edges. */
function groundAhead(world, mob, dirX, dirZ) {
  const def = MOBS[mob.type];
  const ax = mob.x + dirX * (def.width / 2 + 0.5);
  const az = mob.z + dirZ * (def.width / 2 + 0.5);
  const y = Math.floor(mob.y - 0.3);
  return world.isSolid(Math.floor(ax), y, Math.floor(az)) || world.isSolid(Math.floor(ax), y - 1, Math.floor(az));
}

export function spawnMob(type, x, y, z) {
  const def = MOBS[type];
  return {
    type,
    x,
    y,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: Math.random() * Math.PI * 2,
    health: def.health,
    maxHealth: def.health,
    hurt: 0,
    dead: false,
    onGround: false,
    walkPhase: Math.random() * Math.PI * 2,
    timer: 1 + Math.random() * 3,
    wander: Math.random() * Math.PI * 2,
    moving: Math.random() < 0.5,
    attackCooldown: 0,
    shootTimer: 1.5 + Math.random() * 3,
    burning: false,
    herd: !!def.herd,
    homeX: x,
    homeZ: z,
    hostile: !!def.hostile,
  };
}

export function damageMob(mob, amount) {
  if (mob.dead) return false;
  mob.health -= amount;
  mob.hurt = 0.35;
  if (mob.health <= 0) {
    mob.dead = true;
    return true;
  }
  return false;
}

/** Mobs within `radius` of the player, nearest first. */
export function mobsNear(mobs, player, radius, eye) {
  return mobs
    .filter((m) => !m.dead)
    .map((m) => ({
      mob: m,
      dist: Math.hypot(m.x - player.x, (m.y + MOBS[m.type].height * 0.5) - (player.y + 0.9), m.z - player.z),
      eyeDist: Math.hypot(m.x - eye[0], (m.y + MOBS[m.type].height * 0.5) - eye[1], m.z - eye[2]),
    }))
    .filter((entry) => entry.dist < radius)
    .sort((a, b) => a.dist - b.dist);
}

/**
 * Advance every mob. `ctx` carries `{ world, player, isNight, damagePlayer, onKill, onHurtPlayer }`.
 */
export function updateMobs(mobs, dt, ctx) {
  const { world, player } = ctx;
  for (const mob of mobs) {
    if (mob.dead) continue;
    const def = MOBS[mob.type];
    mob.hurt = Math.max(0, mob.hurt - dt);
    mob.attackCooldown = Math.max(0, mob.attackCooldown - dt);
    mob.shootTimer = Math.max(0, (mob.shootTimer ?? 2) - dt);
    mob.timer -= dt;

    const dx = player.x - mob.x;
    const dz = player.z - mob.z;
    const dy = player.y - mob.y;
    const dist = Math.hypot(dx, dz);
    let dirX = 0;
    let dirZ = 0;

    if (mob.timer <= 0) {
      mob.timer = 2 + Math.random() * 4;
      mob.wander = Math.random() * Math.PI * 2;
      mob.moving = Math.random() < 0.6;
    }

    if (mob.type === 'woolkin') {
      const flee = def.flee ?? 4.2;
      if (dist < flee && Math.abs(dy) < 2.5) {
        // The whole herd bolts when one of them is startled.
        dirX = -dx / (dist || 1);
        dirZ = -dz / (dist || 1);
        if (mob.herd) ctx.alertHerd?.(mob);
      } else if (mob.moving) {
        dirX = Math.sin(mob.wander);
        dirZ = Math.cos(mob.wander);
      }
    } else if (ctx.isNight) {
      const repelled = ctx.isRepelled?.(mob) ?? false;
      if (repelled) {
        // Violet torchlight: a Shade will not enter it and backs away instead.
        dirX = -dx / (dist || 1);
        dirZ = -dz / (dist || 1);
      } else if (dist < 26 && Math.abs(dy) < 14) {
        dirX = dx / (dist || 1);
        dirZ = dz / (dist || 1);
        if (def.projectile && mob.shootTimer <= 0 && dist > 4.5 && dist < 24) {
          mob.shootTimer = def.shootEvery ?? 4;
          ctx.spawnProjectile?.(mob, def);
        }
      } else if (mob.moving) {
        dirX = Math.sin(mob.wander);
        dirZ = Math.cos(mob.wander);
      }
    } else {
      // Daylight burns the night-walkers away; the renderer shows the smoke and sparks.
      mob.burning = true;
      mob.health -= dt * 5;
      if (mob.health <= 0) {
        mob.dead = true;
        continue;
      }
    }

    if (dirX || dirZ) {
      mob.yaw = Math.atan2(-dirX, -dirZ);
      if (groundAhead(world, mob, dirX, dirZ)) {
        const speed = def.speed * (mob.hurt > 0 ? 0.7 : 1);
        mob.vx = dirX * speed;
        mob.vz = dirZ * speed;
        mob.walkPhase += dt * (5 + speed);
      } else {
        mob.vx = 0;
        mob.vz = 0;
        // Turn away from the drop.
        mob.wander = (mob.wander ?? 0) + Math.PI * 0.75;
      }
    } else {
      mob.vx *= 0.7;
      mob.vz *= 0.7;
    }

    // Gravity and vertical collision.
    mob.vy -= GRAVITY * dt;
    mob.y += mob.vy * dt;
    if (blocked(world, mob)) {
      mob.y -= mob.vy * dt;
      if (mob.vy < 0) mob.onGround = true;
      mob.vy = 0;
    } else {
      mob.onGround = false;
    }

    const stepX = mob.vx * dt;
    mob.x += stepX;
    if (blocked(world, mob)) {
      mob.x -= stepX;
      if (mob.onGround) mob.vy = 7.4;
    }
    const stepZ = mob.vz * dt;
    mob.z += stepZ;
    if (blocked(world, mob)) {
      mob.z -= stepZ;
      if (mob.onGround) mob.vy = 7.4;
    }

    const eyeDist = Math.hypot(mob.x - player.x, mob.y + def.height * 0.5 - (player.y + 0.9), mob.z - player.z);
    if (def.hostile && ctx.isNight && mob.attackCooldown <= 0 && eyeDist < def.reach + 0.45) {
      mob.attackCooldown = 1.15;
      ctx.damagePlayer?.(def.damage, mob);
    }
    if (mob.y < 0) mob.dead = true;
  }
}

/** Pick surfaces near the player to spawn at, at least `min` and at most `max` blocks away. */
export function chooseSpawn(surfaces, player, min, max, rng) {
  const candidates = [];
  for (const s of surfaces) {
    const d = Math.hypot(s.x - player.x, s.z - player.z);
    if (d < min || d > max) continue;
    if (Math.abs(s.y - player.y) > 16) continue;
    candidates.push(s);
  }
  if (!candidates.length) return null;
  return candidates[Math.floor(rng() * candidates.length)];
}

export { mobBox as mobBounds, blocked as mobBlocked };

/** Spawn a pack of night-walkers on the isles around the player. */
export function spawnNightPack(mobs, world, surfaces, player, rng, count) {
  const hostile = mobs.filter((m) => !m.dead && m.hostile).length;
  const room = Math.max(0, count - hostile);
  let spawned = 0;
  for (let i = 0; i < room; i += 1) {
    const spot = chooseSpawn(surfaces, player, 11, 30, rng);
    if (!spot) break;
    const type = rng() < 0.55 ? 'husk' : 'shade';
    const mob = spawnMob(type, spot.x + (rng() - 0.5) * 2, spot.y + 0.2, spot.z + (rng() - 0.5) * 2);
    if (blocked(world, mob)) continue;
    mobs.push(mob);
    spawned += 1;
  }
  return spawned;
}
