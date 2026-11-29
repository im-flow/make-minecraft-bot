// OVERUNDER v2 playtest. Serves from http://localhost:8080 (node serve.ts), drives the real
// game with keyboard/mouse where possible and the host hooks for deterministic staging.
// One console error or pageerror fails the run.
//   node playtest-v2.mjs
import { chromium } from '/home/hatch/.npm-global/lib/node_modules/playwright/index.mjs';
import { readFileSync, statSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const exe = '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const results = [];
let failures = 0;
const pass = (name) => { results.push(['PASS', name]); console.log('PASS', name); };
const fail = (name, why) => { failures += 1; results.push(['FAIL', name, why]); console.log('FAIL', name, '—', why); };
const check = (name, ok, why = '') => (ok ? pass(name) : fail(name, why));
// A software renderer can run at a couple of frames a second, so every staged change waits
// for the game to actually simulate a frame before it is read back.
const frames = (page, n = 2) => page.evaluate((count) => new Promise((resolve) => {
  let left = count;
  const next = () => { left -= 1; if (left <= 0) resolve(); else requestAnimationFrame(next); };
  requestAnimationFrame(next);
}), n);

const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript(() => {
  HTMLCanvasElement.prototype.requestPointerLock = () => Promise.resolve();
  Object.defineProperty(Document.prototype, 'pointerLockElement', {
    configurable: true,
    get() { return document.getElementById('view'); },
  });
});

// ---- boot
await page.goto('http://localhost:8080/?seed=7');
await page.waitForFunction(() => document.getElementById('boot')?.classList.contains('gone'), null, { timeout: 30000 });
check('boot: title screen visible', await page.locator('#screen-title').isVisible());
check('boot: host exposed', await page.evaluate(() => !!window.__overunder));

// ---- play
await page.locator('#btn-play').click();
await page.waitForTimeout(400);
const mode = await page.evaluate(() => window.__overunder.game.mode);
check('play: mode is play', mode === 'play', String(mode));
check('play: HUD visible', await page.locator('#hud').isVisible());
check('play: shard counter starts 0 / 12', (await page.locator('#shard-count').textContent()).trim() === '0 / 12');

// ---- mining a real Gravitite block
const ore = await page.evaluate(() => {
  const { game } = window.__overunder;
  const p = game.player;
  const fx = -Math.sin(p.yaw);
  const fz = -Math.cos(p.yaw);
  const x = Math.round(p.x + fx * 3);
  const z = Math.round(p.z + fz * 3);
  const y = Math.floor(p.y + 1.2);
  game.world.set(x, y, z, 12);
  const dx = x + 0.5 - p.x;
  const dy = y + 0.5 - (p.y + 1.62);
  const dz = z + 0.5 - p.z;
  p.yaw = Math.atan2(-dx, -dz);
  p.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  return { x, y, z };
});
await frames(page, 3);
const aimed = await page.evaluate((o) => {
  const t = window.__overunder.game.target;
  return !!t && t.x === o.x && t.y === o.y && t.z === o.z;
}, ore);
check('mining: crosshair raycast locks the ore', aimed);
const before = await page.evaluate(() => window.__overunder.game.inventory.countOf(100));
await page.evaluate(() => { window.__overunder.game.leftDown = true; });
// Wait for the break and the shard's drift-and-homing to finish, not for a guessed delay.
const yielded = await page.waitForFunction((n) => window.__overunder.game.inventory.countOf(100) > n, before, { timeout: 30000 }).then(() => true).catch(() => false);
await page.evaluate(() => { window.__overunder.game.leftDown = false; });
const after = await page.evaluate(() => window.__overunder.game.inventory.countOf(100));
check('mining: breaking Gravitite yields a shard', yielded && after > before, `${before} -> ${after}`);
const dropGone = await page.evaluate((o) => window.__overunder.game.world.get(o.x, o.y, o.z) === 0, ore);
check('mining: the ore block is gone', dropGone);

// ---- gravity flip
await page.keyboard.press('KeyG');
await page.waitForTimeout(200);
let flip = await page.evaluate(() => window.__overunder.game.player.flip);
let chip = (await page.locator('#gravity-value').textContent()).trim();
check('flip: G flips gravity up', flip === true && chip.includes('UP'), chip);
await page.keyboard.press('KeyG');
await page.waitForTimeout(200);
flip = await page.evaluate(() => window.__overunder.game.player.flip);
check('flip: G flips gravity back down', flip === false);

// ---- hotbar digits
await page.keyboard.press('Digit3');
await frames(page, 2);
check('hotbar: Digit3 selects slot 3', await page.evaluate(() => window.__overunder.game.inventory.selected === 2));

// ---- place a block with a real right click
const place = await page.evaluate(() => {
  const { game } = window.__overunder;
  game.inventory.add(13, 5);
  const slot = game.inventory.slots.findIndex((s) => s && s.id === 13);
  game.inventory.select(Math.max(0, Math.min(8, slot)));
  game.player.pitch = -0.7;
  return { count: game.inventory.countOf(13), slot, selected: game.inventory.selectedId() };
});
await frames(page, 2);
const targetBefore = await page.evaluate(() => {
  const t = window.__overunder.game.target;
  return t ? { x: t.x + t.normal[0], y: t.y + t.normal[1], z: t.z + t.normal[2] } : null;
});
await page.mouse.click(640, 360, { button: 'right' });
await frames(page, 2);
const placed = await page.evaluate((t) => {
  if (!t) return null;
  const { game } = window.__overunder;
  return { id: game.world.get(t.x, t.y, t.z), count: game.inventory.countOf(13) };
}, targetBefore);
check('place: right click sets a block and spends one',
  !!placed && placed.id !== 0 && placed.count === place.count - 1,
  JSON.stringify(placed));

// ---- crafting
await page.evaluate(() => {
  const inv = window.__overunder.game.inventory;
  inv.add(13, 3);
  inv.add(101, 2);
});
await page.keyboard.press('KeyE');
await page.waitForTimeout(300);
check('craft: pack screen opens', await page.locator('#screen-pack').isVisible());
const pickRecipe = page.locator('#recipes button.recipe', { hasText: 'Timber Pick' }).first();
await pickRecipe.click();
await page.waitForTimeout(250);
check('craft: Timber Pick enters the pack', await page.evaluate(() => window.__overunder.game.inventory.countOf(102) >= 1));
await page.keyboard.press('KeyE');
await page.waitForTimeout(250);

// ---- win screen and restart
await page.evaluate(() => window.__overunder.giveShards(12));
await frames(page, 3);
check('win: 12 shards shows the win screen', await page.locator('#screen-won').isVisible());
const wonText = ((await page.locator('#won-text').textContent()) ?? '').trim();
check('win: win text names the run', wonText.length > 10, wonText.slice(0, 60));
await page.locator('#btn-restart').click();
await page.waitForTimeout(500);
const restart = await page.evaluate(() => ({ mode: window.__overunder.game.mode, shards: window.__overunder.game.inventory.countOf(100) }));
check('restart: play again starts a fresh run', restart.mode === 'play' && restart.shards === 0, JSON.stringify(restart));

// ---- lose to the void, then respawn
await page.evaluate(() => window.__overunder.giveShards(3));
await page.waitForTimeout(150);
await page.evaluate(() => { window.__overunder.game.player.y = 1; });
await page.waitForTimeout(700);
check('lose: falling below the void shows the death screen', await page.locator('#screen-dead').isVisible());
await page.locator('#btn-respawn').click();
await page.waitForTimeout(500);
const respawn = await page.evaluate(() => ({ mode: window.__overunder.game.mode, shards: window.__overunder.game.inventory.countOf(100) }));
check('respawn: back in play, poorer in shards', respawn.mode === 'play' && respawn.shards < 3, JSON.stringify(respawn));

// ---- night hostiles
await page.evaluate(() => window.__overunder.setClock(300 * 0.58));
await page.waitForFunction(() => window.__overunder.game.mobs.some((m) => !m.dead && m.hostile), null, { timeout: 20000 }).catch(() => {});
const night = await page.evaluate(() => {
  const g = window.__overunder.game;
  return { isNight: g.isNight, hostile: g.mobs.filter((m) => !m.dead && m.hostile).length, wave: g.nightWave };
});
check('night: clock turns to night and hunters spawn', night.isNight && night.hostile > 0, JSON.stringify(night));
check('night: wave counter is visible', await page.locator('#night-wave').isVisible());

// ---- every staged screenshot renders a non-blank frame
const shots = JSON.parse(readFileSync('shots.json', 'utf8'));
mkdirSync(join(tmpdir(), 'overunder-shots'), { recursive: true });
for (const shot of shots) {
  await page.goto(`http://localhost:8080/${shot.query}`);
  await page.waitForFunction(() => window.__shotReady === true, null, { timeout: 30000 });
  const variance = await page.evaluate(() => {
    const host = window.__overunder;
    host.renderOnce();
    const gl = host.renderer.gl;
    const w = host.renderer.canvas.width;
    const h = host.renderer.canvas.height;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let n = 0, sum = 0, sum2 = 0;
    for (let i = 0; i < px.length; i += 4 * 97) {
      const v = (px[i] + px[i + 1] + px[i + 2]) / 3;
      n += 1; sum += v; sum2 += v * v;
    }
    return Math.sqrt(sum2 / n - (sum / n) ** 2);
  });
  const path = join(tmpdir(), 'overunder-shots', shot.name);
  await page.screenshot({ path, type: 'jpeg', quality: 85 });
  const bytes = statSync(path).size;
  check(`shot ${shot.name}: rendered and non-blank`, variance > 6 && bytes > 20000, `variance ${variance.toFixed(1)}, ${bytes} bytes`);
}

// ---- errors
check('no console errors or page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
console.log(`\n${results.filter((r) => r[0] === 'PASS').length} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
