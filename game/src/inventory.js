// The player's pack: nine hotbar slots over a 27-slot satchel, stack merging, the hotbar
// selection, and shapeless crafting checked against the recipes in the config.

import { ITEMS, RECIPES, isBlockItem } from './config.js';

export const HOTBAR_SIZE = 9;
export const PACK_SIZE = 36;

export function stackLimit(id) {
  if (isBlockItem(id)) return 64;
  return ITEMS[id]?.stack ?? 64;
}

export class Inventory {
  constructor() {
    this.slots = new Array(PACK_SIZE).fill(null);
    this.selected = 0;
    /** Bumped on every change so the HUD knows when to repaint the slots. */
    this.version = 0;
  }

  clear() {
    this.slots.fill(null);
    this.selected = 0;
    this.version += 1;
  }

  /** Add `count` of a stack id, merging first; returns how many did not fit. */
  add(id, count = 1) {
    if (!id || count <= 0) return count;
    const limit = stackLimit(id);
    let left = count;
    for (let i = 0; i < this.slots.length && left > 0; i += 1) {
      const slot = this.slots[i];
      if (slot && slot.id === id && slot.count < limit) {
        const take = Math.min(limit - slot.count, left);
        slot.count += take;
        left -= take;
      }
    }
    for (let i = 0; i < this.slots.length && left > 0; i += 1) {
      if (!this.slots[i]) {
        const take = Math.min(limit, left);
        this.slots[i] = { id, count: take };
        left -= take;
      }
    }
    this.version += 1;
    return left;
  }

  /** How many of `id` fit without spilling. */
  spaceFor(id, count) {
    const limit = stackLimit(id);
    let room = 0;
    for (const slot of this.slots) {
      if (!slot) room += limit;
      else if (slot.id === id) room += Math.max(0, limit - slot.count);
    }
    return room >= count;
  }

  countOf(id) {
    let total = 0;
    for (const slot of this.slots) if (slot && slot.id === id) total += slot.count;
    return total;
  }

  /** Does the pack hold a crafted item with this property (magnet, anchor)? */
  hasGear(prop) {
    if (!prop) return false;
    return this.slots.some((slot) => slot && ITEMS[slot.id]?.[prop]);
  }

  /** How many shards a recipe spends, for the workbench's trade-off line. */
  shardCost(recipe) {
    return recipe.shard ? (recipe.in[100] ?? 0) : 0;
  }

  remove(id, count) {
    if (this.countOf(id) < count) return false;
    let left = count;
    for (let i = 0; i < this.slots.length && left > 0; i += 1) {
      const slot = this.slots[i];
      if (!slot || slot.id !== id) continue;
      const take = Math.min(slot.count, left);
      slot.count -= take;
      left -= take;
      if (slot.count <= 0) this.slots[i] = null;
    }
    this.version += 1;
    return true;
  }

  selectedStack() {
    return this.slots[this.selected];
  }

  selectedId() {
    return this.slots[this.selected]?.id ?? 0;
  }

  /** Consume one of the selected stack (placing a block). */
  consumeSelected() {
    const slot = this.slots[this.selected];
    if (!slot) return;
    slot.count -= 1;
    if (slot.count <= 0) this.slots[this.selected] = null;
    this.version += 1;
  }

  select(index) {
    if (index >= 0 && index < HOTBAR_SIZE) this.selected = index;
    this.version += 1;
  }

  scroll(delta) {
    this.selected = (this.selected + delta + HOTBAR_SIZE) % HOTBAR_SIZE;
    this.version += 1;
  }

  canCraft(recipe) {
    for (const [id, count] of Object.entries(recipe.in)) {
      if (this.countOf(Number(id)) < count) return false;
    }
    return this.spaceFor(recipe.out, recipe.count);
  }

  craft(recipe) {
    if (!this.canCraft(recipe)) return false;
    for (const [id, count] of Object.entries(recipe.in)) this.remove(Number(id), count);
    this.add(recipe.out, recipe.count);
    return true;
  }

  /** Shift-click behaviour in the pack: hotbar and satchel swap halves. */
  quickMove(index) {
    if (index < 0 || index >= PACK_SIZE) return;
    const slot = this.slots[index];
    if (!slot) return;
    const [from, to] = index < HOTBAR_SIZE ? [HOTBAR_SIZE, PACK_SIZE] : [0, HOTBAR_SIZE];
    for (let i = from; i < to; i += 1) {
      if (!this.slots[i]) {
        this.slots[i] = slot;
        this.slots[index] = null;
        this.version += 1;
        return;
      }
    }
  }
}

/** The recipes in display order, with their ingredient list resolved for the UI. */
export function recipeList() {
  return RECIPES.map((recipe) => ({ ...recipe }));
}
