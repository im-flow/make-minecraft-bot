// The player's body and its one odd rule: `flip` inverts the direction gravity pulls, so the
// same AABB walks on the tops of islands or on their undersides. Movement is axis-separated
// AABB collision against the voxels, resolved in small sub-steps, with a voxel DDA ray for
// the block in front of the eye.

import { PLAYER, SKY_CEILING, VOID_DEATH_Y } from './config.js';

/** Does the box overlap any solid block? Touching faces do not count. */
export function boxBlocked(world, minX, minY, minZ, maxX, maxY, maxZ) {
  const x0 = Math.floor(minX + 1e-6);
  const x1 = Math.floor(maxX - 1e-6);
  const y0 = Math.floor(minY + 1e-6);
  const y1 = Math.floor(maxY - 1e-6);
  const z0 = Math.floor(minZ + 1e-6);
  const z1 = Math.floor(maxZ - 1e-6);
  for (let y = y0; y <= y1; y += 1) {
    for (let z = z0; z <= z1; z += 1) {
      for (let x = x0; x <= x1; x += 1) {
        if (world.isSolid(x, y, z)) return true;
      }
    }
  }
  return false;
}

/** The camera's eye position for a player. */
export function eyePosition(player) {
  return [player.x, player.y + PLAYER.eye, player.z];
}

/** The point a player is aiming at, `reach` blocks out. */
export function lookDirection(player) {
  const cp = Math.cos(player.pitch);
  return [-Math.sin(player.yaw) * cp, Math.sin(player.pitch), -Math.cos(player.yaw) * cp];
}

/**
 * Step through the voxel grid with a ray and return the first solid block, the face it was
 * entered by, and the distance. Air, water and leaves are passed through; leaves count as
 * solid to the ray. Far cells outside the world are skipped.
 */
export function raycastVoxel(world, origin, dir, maxDist) {
  let x = Math.floor(origin[0]);
  let y = Math.floor(origin[1]);
  let z = Math.floor(origin[2]);
  const stepX = dir[0] > 0 ? 1 : -1;
  const stepY = dir[1] > 0 ? 1 : -1;
  const stepZ = dir[2] > 0 ? 1 : -1;
  const tDeltaX = Math.abs(1 / (dir[0] || 1e-9));
  const tDeltaY = Math.abs(1 / (dir[1] || 1e-9));
  const tDeltaZ = Math.abs(1 / (dir[2] || 1e-9));
  const frac = (v) => v - Math.floor(v);
  let tMaxX = (dir[0] > 0 ? 1 - frac(origin[0]) : frac(origin[0])) * tDeltaX;
  let tMaxY = (dir[1] > 0 ? 1 - frac(origin[1]) : frac(origin[1])) * tDeltaY;
  let tMaxZ = (dir[2] > 0 ? 1 - frac(origin[2]) : frac(origin[2])) * tDeltaZ;
  let normal = [0, 0, 0];
  let distance = 0;
  for (let i = 0; i < 200 && distance <= maxDist; i += 1) {
    if (world.isSolid(x, y, z)) {
      return { x, y, z, normal, distance };
    }
    if (tMaxX < tMaxY && tMaxX < tMaxZ) {
      x += stepX;
      distance = tMaxX;
      tMaxX += tDeltaX;
      normal = [-stepX, 0, 0];
    } else if (tMaxY < tMaxZ) {
      y += stepY;
      distance = tMaxY;
      tMaxY += tDeltaY;
      normal = [0, -stepY, 0];
    } else {
      z += stepZ;
      distance = tMaxZ;
      tMaxZ += tDeltaZ;
      normal = [0, 0, -stepZ];
    }
  }
  return null;
}

export class Player {
  constructor(spawn) {
    this.x = spawn.x;
    this.y = spawn.y;
    this.z = spawn.z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.yaw = Math.PI * 0.08;
    this.pitch = -0.12;
    this.flip = false;
    this.onGround = false;
    this.walked = 0;
    this.health = PLAYER.maxHealth;
    this.hunger = PLAYER.maxHunger;
    this.hurtCooldown = 0;
    this.fallPeak = 0;
    this.flipCooldown = 0;
    this.cameraShake = 0;
    this.dead = false;
    /** A Gravity Anchor in the pack: flip freely, land softly. */
    this.anchor = false;
  }

  get width() {
    return PLAYER.width;
  }

  get height() {
    return PLAYER.height;
  }

  /** The direction gravity currently pulls: 1 is up, -1 is down. */
  get gravityDir() {
    return this.flip ? 1 : -1;
  }

  bounds() {
    const half = PLAYER.width / 2;
    return [this.x - half, this.y, this.z - half, this.x + half, this.y + PLAYER.height, this.z + half];
  }

  collides(world) {
    const [x0, y0, z0, x1, y1, z1] = this.bounds();
    return boxBlocked(world, x0, y0, z0, x1, y1, z1);
  }

  /** Move along one axis in small steps, stopping at the first solid block. */
  slide(world, axis, amount) {
    if (amount === 0) return false;
    const steps = Math.max(1, Math.ceil(Math.abs(amount) / 0.05));
    const step = amount / steps;
    for (let i = 0; i < steps; i += 1) {
      if (axis === 0) this.x += step;
      else if (axis === 1) this.y += step;
      else this.z += step;
      if (this.collides(world)) {
        if (axis === 0) this.x -= step;
        else if (axis === 1) this.y -= step;
        else this.z -= step;
        return true;
      }
    }
    return false;
  }

  /** Invert the player's gravity. Returns true when the flip happened. */
  toggleGravity() {
    if (this.flipCooldown > 0 && !this.anchor) return false;
    this.flip = !this.flip;
    this.vy *= 0.25;
    this.onGround = false;
    this.flipCooldown = this.anchor ? 0 : 0.45;
    this.cameraShake = 1;
    return true;
  }

  /**
   * One physics step. `intent` is `{ forward, strafe, jump, sprint }` in -1..1, and `events`
   * receives `fall` (with damage), `void` and `ceiling` notifications.
   */
  update(dt, world, intent, events) {
    this.flipCooldown = Math.max(0, this.flipCooldown - dt);
    this.hurtCooldown = Math.max(0, this.hurtCooldown - dt);
    this.cameraShake = Math.max(0, this.cameraShake - dt * 3);

    const speed = intent.sprint ? PLAYER.sprint : PLAYER.walk;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // Camera-relative movement: yaw 0 faces -Z.
    let wishX = -sin * intent.forward + cos * intent.strafe;
    let wishZ = -cos * intent.forward - sin * intent.strafe;
    const len = Math.hypot(wishX, wishZ);
    if (len > 1) {
      wishX /= len;
      wishZ /= len;
    }
    const accel = this.onGround ? 16 : 5;
    this.vx += (wishX * speed - this.vx) * Math.min(1, accel * dt);
    this.vz += (wishZ * speed - this.vz) * Math.min(1, accel * dt);

    const g = PLAYER.gravity * this.gravityDir;
    this.vy += g * dt;
    if (Math.abs(this.vy) > PLAYER.maxFall) this.vy = Math.sign(this.vy) * PLAYER.maxFall;

    if (intent.jump && this.onGround) {
      this.vy = -PLAYER.jump * this.gravityDir;
      this.onGround = false;
    }

    const wantedVx = this.vx;
    const wantedVz = this.vz;
    this.slide(world, 0, this.vx * dt);
    this.slide(world, 2, this.vz * dt);
    const hitY = this.slide(world, 1, this.vy * dt);

    const fallingSpeed = this.vy * this.gravityDir < 0 ? -this.vy * this.gravityDir : 0;
    if (hitY) {
      const impact = Math.abs(this.vy);
      this.vy = 0;
      if (!this.onGround && impact > 15 && !this.anchor) {
        const damage = Math.round((impact - 15) * 0.85);
        if (damage > 0) events.fall?.(damage);
      }
      this.onGround = true;
    } else {
      this.onGround = false;
    }
    void fallingSpeed;
    void wantedVx;
    void wantedVz;

    // Keep the body out of blocks if a place or a world change left it inside one.
    if (this.collides(world)) {
      for (let i = 0; i < 8 && this.collides(world); i += 1) this.y += this.gravityDir * 0.1;
    }

    const horizontal = Math.hypot(this.vx, this.vz) * dt;
    if (this.onGround) this.walked += horizontal;

    if (this.y > SKY_CEILING && this.flip) {
      this.flip = false;
      this.vy = Math.min(this.vy, 1.5);
      this.onGround = false;
      events.ceiling?.();
    }
    if (this.y < VOID_DEATH_Y) {
      events.void?.();
    }
  }
}
