// The DOM side of OVERUNDER: the HUD (life, food, shard goal, clock, gravity chip, hotbar,
// crosshair and mining ring), the title/help/pause/pack/death/win screens, recipes and
// transient toasts. It reads the game state and never changes it, except through the
// callbacks handed in by main.js.

import {
  CORE_STAGES, CORE_STAGE_TEXT, ITEMS, coreStageFor, itemName, itemTile, isBlockItem, SHARDS_TO_WIN,
} from './config.js';
import { HOTBAR_SIZE, PACK_SIZE, recipeList } from './inventory.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor(callbacks) {
    this.cb = callbacks;
    this.atlasUrl = '';
    this.atlasTile = 32;
    this.hotbarVersion = -1;
    this.packVersion = -1;
    this.screen = 'title';
    this.toastTimer = 0;
    this.hintTimer = 0;
    this.pipsBuilt = false;
    this.buildHotbar();
    this.bind();
  }

  setAtlas(url) {
    this.atlasUrl = url;
    const icon = $('objective-icon');
    if (icon) icon.style.cssText += this.iconCss(itemTile(100), 22);
  }

  /** The CSS that paints one atlas tile as an icon of `size` pixels. */
  iconCss(tile, size) {
    const col = tile % 8;
    const row = Math.floor(tile / 8);
    return [
      `background-image:url(${this.atlasUrl})`,
      `background-size:${8 * size}px ${4 * size}px`,
      `background-position:${-col * size}px ${-row * size}px`,
      `width:${size}px`,
      `height:${size}px`,
    ].join(';');
  }

  buildHotbar() {
    const bar = $('hotbar');
    bar.innerHTML = '';
    for (let i = 0; i < HOTBAR_SIZE; i += 1) {
      const slot = document.createElement('div');
      slot.className = 'slot';
      slot.dataset.slot = String(i);
      slot.innerHTML = `<span class="num">${i + 1}</span><span class="icon"></span><span class="count"></span>`;
      bar.appendChild(slot);
    }
  }

  bind() {
    const on = (id, fn) => {
      const el = $(id);
      if (el) el.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        fn();
      });
    };
    on('btn-play', () => this.cb.onPlay?.());
    on('btn-continue', () => this.cb.onContinue?.());
    on('btn-help', () => this.cb.onHelp?.('title'));
    on('btn-help-back', () => this.cb.onHelpBack?.());
    on('btn-resume', () => this.cb.onResume?.());
    on('btn-pause-help', () => this.cb.onHelp?.('pause'));
    on('btn-save-quit', () => this.cb.onSaveQuit?.());
    on('btn-respawn', () => this.cb.onRespawn?.());
    on('btn-restart', () => this.cb.onRestart?.());
    on('btn-sound', () => this.cb.onToggleSound?.());
  }

  setSound(on) {
    const btn = $('btn-sound');
    if (btn) btn.textContent = `Sound: ${on ? 'on' : 'off'}`;
  }

  setContinueAvailable(available) {
    $('btn-continue').classList.toggle('hidden', !available);
  }

  /** Show one screen by name, or 'none' to play with just the HUD. */
  setScreen(name) {
    this.screen = name;
    const map = {
      title: 'screen-title',
      help: 'screen-help',
      pause: 'screen-pause',
      pack: 'screen-pack',
      dead: 'screen-dead',
      won: 'screen-won',
    };
    for (const [key, id] of Object.entries(map)) {
      $(id).classList.toggle('hidden', key !== name);
    }
    const playing = name === 'none' || name === 'pack';
    $('hud').classList.toggle('hidden', !playing && name !== 'pause' && name !== 'dead');
    const showHint = name === 'none' || name === 'pack';
    $('hint').classList.toggle('hidden', !showHint);
    document.getElementById('view').style.cursor = name === 'none' ? 'crosshair' : 'default';
  }

  setPausedLook(paused) {
    $('screen-pause').classList.toggle('hidden', !paused);
  }

  setLockHint(visible) {
    $('lock-hint').classList.toggle('hidden', !visible);
  }

  buildPips() {
    if (this.pipsBuilt) return;
    const hearts = $('hearts');
    const hunger = $('hunger');
    hearts.innerHTML = '';
    hunger.innerHTML = '';
    for (let i = 0; i < 10; i += 1) {
      const a = document.createElement('span');
      a.className = 'pip';
      hearts.appendChild(a);
      const b = document.createElement('span');
      b.className = 'pip hunger';
      hunger.appendChild(b);
    }
    this.pipsBuilt = true;
  }

  /** Update the in-play HUD; called every frame with the live game object. */
  update(game) {
    this.buildPips();
    const hearts = $('hearts').children;
    const hunger = $('hunger').children;
    for (let i = 0; i < 10; i += 1) {
      const hp = Math.max(0, game.player.health - i * 2);
      hearts[i].className = `pip${hp >= 2 ? ' full' : hp >= 1 ? ' half' : ''}`;
      const food = Math.max(0, game.player.hunger - i);
      hunger[i].className = `pip hunger${food >= 1 ? ' full' : food > 0 ? ' half' : ''}`;
    }
    const shards = game.inventory.countOf(100);
    $('shard-count').textContent = `${shards} / ${SHARDS_TO_WIN}`;

    // The next stage of the Sky Core, always one line and always visible.
    const stage = coreStageFor(shards);
    const nextStage = $('next-stage');
    if (nextStage) {
      if (stage >= CORE_STAGES.length - 1) nextStage.textContent = 'CORE CHARGED — the sky is yours';
      else {
        const need = CORE_STAGES[stage + 1] - shards;
        nextStage.textContent = `NEXT: ${need} shard${need === 1 ? '' : 's'} → ${CORE_STAGE_TEXT[stage + 1].toLowerCase()}`;
      }
    }

    const clockText = $('clock-text');
    if (clockText) clockText.textContent = `Day ${game.day} · ${game.clockText}`;
    const daybar = $('daybar');
    const fill = $('daybar-fill');
    if (daybar && fill) {
      const frac = game.clockFraction ?? 0;
      fill.style.width = `${Math.round(frac * 100)}%`;
      const mark = $('daybar-mark');
      if (mark) mark.style.left = `${Math.round(frac * 100)}%`;
      daybar.classList.toggle('night', !!game.isNight);
    }

    // Night wave: which night it is and how many hunters are still up.
    const wave = $('night-wave');
    if (wave) {
      const hunters = game.mobs.filter((m) => !m.dead && m.hostile).length;
      const show = !!game.isNight && hunters > 0;
      wave.classList.toggle('hidden', !show);
      if (show) wave.textContent = `NIGHT ${Math.max(1, game.nightWave)} · ${hunters} LEFT`;
    }

    // Compass to the nearest named Drift: a rotating arrow, a name and a distance.
    const compass = $('compass');
    if (compass) {
      const c = game.compass;
      const show = c && c.name && c.name !== '—';
      compass.classList.toggle('hidden', !show);
      if (show) {
        $('compass-arrow').style.transform = `rotate(${Math.round(c.angle)}deg)`;
        $('compass-name').textContent = c.name;
        $('compass-dist').textContent = `${c.dist}m`;
      }
    }
    const chip = $('gravity-chip');
    chip.classList.toggle('flipped', game.player.flip);
    $('gravity-value').textContent = game.player.flip ? 'UP ↑ FLIPPED' : 'DOWN ↓';
    $('gravity-chip').querySelector('em').textContent = game.player.flip ? 'G to fall back' : 'G to fall up';

    if (game.inventory.version !== this.hotbarVersion) {
      this.hotbarVersion = game.inventory.version;
      this.refreshHotbar(game.inventory);
    }
    for (const slot of $('hotbar').children) {
      slot.classList.toggle('active', Number(slot.dataset.slot) === game.inventory.selected);
    }

    const ring = $('dig-ring');
    const mining = game.mining;
    if (mining && mining.progress > 0.02) {
      ring.classList.add('on');
      ring.querySelector('circle').style.strokeDashoffset = String(94.2 * (1 - Math.min(1, mining.progress)));
    } else {
      ring.classList.remove('on');
    }

    const hint = $('hint');
    if (game.playTime > 30) {
      hint.classList.add('fade', 'hidden');
    } else {
      hint.classList.remove('hidden');
      if (game.playTime > 26) hint.classList.add('fade');
      else hint.classList.remove('fade');
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= 1;
      if (this.toastTimer <= 0) $('toast').classList.add('out');
    }
  }

  refreshHotbar(inv) {
    const bar = $('hotbar');
    for (let i = 0; i < HOTBAR_SIZE; i += 1) {
      const el = bar.children[i];
      const stack = inv.slots[i];
      const icon = el.querySelector('.icon');
      const count = el.querySelector('.count');
      if (stack) {
        icon.style.cssText = this.iconCss(itemTile(stack.id), 38);
        count.textContent = stack.count > 1 ? String(stack.count) : '';
      } else {
        icon.style.cssText = 'display:none';
        count.textContent = '';
      }
    }
  }

  /** Rebuild the pack and workbench. */
  refreshPack(inv) {
    const grid = $('pack-grid');
    const belt = $('pack-hotbar');
    grid.innerHTML = '';
    belt.innerHTML = '';
    const make = (index, parent) => {
      const slot = document.createElement('div');
      slot.className = 'slot';
      slot.dataset.slot = String(index);
      const stack = inv.slots[index];
      slot.innerHTML = `<span class="icon"></span><span class="count"></span>`;
      const icon = slot.querySelector('.icon');
      if (stack) {
        icon.style.cssText = this.iconCss(itemTile(stack.id), 32);
        slot.querySelector('.count').textContent = stack.count > 1 ? String(stack.count) : '';
        slot.title = `${itemName(stack.id)} ×${stack.count}`;
      } else {
        icon.style.display = 'none';
      }
      slot.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.cb.onPackSlot?.(index);
      });
      parent.appendChild(slot);
    };
    for (let i = HOTBAR_SIZE; i < PACK_SIZE; i += 1) make(i, grid);
    for (let i = 0; i < HOTBAR_SIZE; i += 1) make(i, belt);

    const list = $('recipes');
    list.innerHTML = '';
    for (const recipe of recipeList()) {
      const button = document.createElement('button');
      const can = inv.canCraft(recipe);
      button.className = `recipe${can ? '' : ' locked'}`;
      const needs = Object.entries(recipe.in)
        .map(([id, count]) => `${count}× ${itemName(Number(id))}`)
        .join(' + ');
      const shardLine = recipe.shard
        ? '<span class="shards">SPENDS ' + inv.shardCost(recipe) + ' SHARDS OF THE CORE</span>'
        : '';
      button.innerHTML = `
        <span class="icon" style="${this.iconCss(itemTile(recipe.out), 32)}"></span>
        <span>
          <span class="name">${recipe.count > 1 ? `${recipe.count}× ` : ''}${itemName(recipe.out)}</span>
          <span class="need">${needs} — ${recipe.blurb}</span>
          ${shardLine}
        </span>
        <span class="make">${can ? 'craft' : 'need'}</span>`;
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.cb.onCraft?.(recipe);
      });
      list.appendChild(button);
    }
  }

  setPauseStats(text) {
    $('pause-stats').textContent = text;
  }

  setDead(title, text) {
    $('dead-title').textContent = title;
    $('dead-text').textContent = text;
  }

  setWon(text) {
    $('won-text').textContent = text;
  }

  /** Hide any current toast at once (used when staging a screenshot). */
  clearToast() {
    this.toastTimer = 0;
    const el = $('toast');
    el.textContent = '';
    el.className = 'hidden';
  }

  toast(text, kind = '') {
    const el = $('toast');
    el.textContent = text;
    el.className = kind === 'hidden' ? '' : kind;
    el.classList.remove('out', 'hidden');
    this.toastTimer = 150;
  }

  flash(which) {
    const el = which === 'damage' ? $('damage-flash') : $('flip-flash');
    el.classList.add('on');
    setTimeout(() => el.classList.remove('on'), 90);
  }
}
