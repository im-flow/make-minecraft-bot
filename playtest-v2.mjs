// OVERUNDER v2 acceptance playtest. Boots the game in headless Chromium against the local
// static server on :8080 and walks the whole loop: title, play/HUD, mining, gravity flip,
// hotbar, placing, crafting, win/restart, void death/respawn, night spawns, and every staged
// screenshot. Engine-level steps use window.__overunder (the game's own staging hooks); input
// steps use real keyboard/mouse events. Not part of the entry (lives at the repo root).
import { chromium } from '/home/hatch/.npm-global/lib/node_modules/playwright/index.mjs';
import { readFileSync, writeFileSync, statSync } from 'node:fs';

const BASE = 'http://localhost:8080';
const results = [];
const errors = [];
let failed = 0;

function report(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

const browser = await chromium.launch({
  executablePath: '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
  args: ['--no-sandbox', '--use-gl=swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.addInitScript(() => {
  HTMLCanvasElement.prototype.requestPointerLock = () => Promise.resolve();
  Object.defineProperty(document, 'pointerLockElement', {
    get() { return document.getElementById('view'); },
  });
});

const state = () => page.evaluate(() => {
  const g = window.__overunder.game;
  return {
    mode: g.mode,
    shards: g.inventory.countOf(100),
    health: g.player.health,
    flip: g.player.flip,
    night: g.isNight,
    clock: g.clock,
    hostiles: g.mobs.filter((m) => !m.dead && m.hostile).length,
    selected: g.inventory.selected,
  };
});

async function clickId(id) {
  await page.click(`#${id}`);
}

try {
  await page.goto(`${BASE}/?seed=7`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__shotReady !== undefined || document.getElementById('boot').classList.contains('gone'), null, { timeout: 30000 });
  await page.waitForSelector('#boot.gone', { state: 'attached' });
  const hasHost = await page.evaluate(() => !!window.__overunder);
  const titleShown = await page.isVisible('#screen-title');
  report('boot: no errors, __overunder, title visible', hasHost && titleShown, `host=${hasHost} title=${titleShown}`);

  await clickId('btn-play');
  await page.waitForTimeout(300);
  let s = await state();
  const hudVisible = await page.isVisible('#hud');
  const shardText = await page.textContent('#shard-count');
  report('play: mode, HUD, 0/12', s.mode === 'play' && hudVisible && shardText.includes('0 / 12'), `mode=${s.mode} hud=${hudVisible} shard="${shardText}"`);

  // MINING (engine-level, deterministic): an ore wall straight ahead at eye level, so the
  // crosshair is guaranteed to land on Gravitite rather than the ground below it.
  await page.evaluate(() => {
    const host = window.__overunder;
    const g = host.game;
    const px = Math.floor(g.player.x);
    const pz = Math.floor(g.player.z);
    g.player.yaw = 0;
    g.player.pitch = 0;
    g.player.x = px + 0.5;
    g.player.z = pz + 0.5;
    const ey = Math.floor(g.player.y + 1.62);
    for (let dy = 0; dy <= 2; dy += 1) {
      for (let dz = -3; dz <= -1; dz += 1) host.placeRaw(px, ey + dy, pz + dz, 12);
    }
    g.leftDown = true;
  });
  // Hold the mine until a shard is actually collected (software GL runs the clock slow).
  await page.waitForFunction(() => window.__overunder.game.inventory.countOf(100) >= 1, null, { timeout: 45000 }).catch(() => {});
  await page.evaluate(() => { window.__overunder.game.leftDown = false; });
  s = await state();
  report('mining: a Gravitite ore yields a collected shard', s.shards >= 1, `shards=${s.shards}`);

  // G flips gravity both ways.
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(500);
  const upText = await page.textContent('#gravity-value');
  await page.waitForFunction(() => window.__overunder.game.player.flipCooldown <= 0, null, { timeout: 15000 });
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(500);
  const downText = await page.textContent('#gravity-value');
  report('gravity: G flips up and back', upText.includes('UP') && downText.includes('DOWN'), `${upText} / ${downText}`);

  // Hotbar keys select slots.
  await page.keyboard.press('Digit3');
  await page.waitForTimeout(150);
  s = await state();
  report('hotbar: Digit3 selects slot 3', s.selected === 2, `selected=${s.selected}`);

  // PLACE (real right click, pointer lock stubbed above): a block under the crosshair.
  const placed = await page.evaluate(() => {
    const g = window.__overunder.game;
    g.player.pitch = -1.25;
    g.inventory.selected = 0;
    g.inventory.slots[0] = { id: 1, count: 8 };
    g.inventory.version += 1;
    return g.inventory.slots[0].count;
  });
  await page.waitForTimeout(1400);
  await page.mouse.click(640, 360, { button: 'right' });
  await page.waitForTimeout(700);
  const afterPlace = await page.evaluate(() => window.__overunder.game.inventory.slots[0]?.count ?? 0);
  report('place: right click consumes one block', afterPlace === placed - 1, `${placed} -> ${afterPlace}`);

  // CRAFT: give planks + sticks, open the pack, craft a Timber Pick.
  await page.evaluate(() => {
    window.__overunder.setHotbar([[101, 12], [13, 12], [1, 10]]);
  });
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(700);
  const packShown = await page.isVisible('#screen-pack');
  const crafted = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('#recipes .recipe'));
    const pick = buttons.find((b) => b.textContent.includes('Timber Pick'));
    if (!pick) return false;
    pick.click();
    return true;
  });
  await page.waitForTimeout(300);
  const pickCount = await page.evaluate(() => window.__overunder.game.inventory.countOf(102));
  report('craft: pack opens and Timber Pick crafts', packShown && crafted && pickCount >= 1, `pack=${packShown} pick=${pickCount}`);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);

  // WIN: fill the core (engine-level shard grant) and restart.
  await page.evaluate(() => { window.__overunder.giveShards(12); });
  await page.waitForTimeout(600);
  const wonShown = await page.isVisible('#screen-won');
  const wonText = await page.textContent('#won-text');
  report('win: 12 shards shows the win screen', wonShown && wonText.length > 0, `shown=${wonShown} text="${wonText.slice(0, 40)}"`);
  await clickId('btn-restart');
  await page.waitForTimeout(400);
  s = await state();
  const resetText = await page.textContent('#shard-count');
  report('restart: back to play at 0/12', s.mode === 'play' && s.shards === 0 && resetText.includes('0 / 12'), `mode=${s.mode} shards=${s.shards}`);

  // LOSE (void) and respawn.
  await page.evaluate(() => { window.__overunder.game.player.y = 1; });
  await page.waitForTimeout(1600);
  const deadShown = await page.isVisible('#screen-dead');
  report('lose: the void shows the death screen', deadShown, `shown=${deadShown}`);
  await clickId('btn-respawn');
  await page.waitForTimeout(500);
  s = await state();
  report('respawn: returns to play', s.mode === 'play', `mode=${s.mode}`);

  // NIGHT: set the clock past dusk, expect hostile spawns and the wave counter.
  await page.evaluate(async () => {
    const mod = await import('/src/config.js');
    const g = window.__overunder.game;
    window.__overunder.setClock(mod.DAY_LENGTH * 0.58 + 5);
  });
  await page.waitForTimeout(9000);
  s = await state();
  const clockText = await page.textContent('#clock-text');
  const waveShown = await page.isVisible('#night-wave');
  report('night: clock reads night, hostiles spawn, wave counter shows', /Night|Dusk/.test(clockText) && s.hostiles > 0 && waveShown, `clock="${clockText}" hostiles=${s.hostiles} wave=${waveShown}`);

  // SCREENSHOTS: every shots.json entry reaches __shotReady and renders non-blank.
  const shots = JSON.parse(readFileSync('shots.json', 'utf8'));
  for (const shot of shots) {
    await page.goto(`${BASE}/${shot.query}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__shotReady === true, null, { timeout: 30000 });
    await page.waitForTimeout(900);
    const buf = await page.screenshot({ type: 'jpeg', quality: 84 });
    const out = `/tmp/playtest-${shot.name}`;
    writeFileSync(out, buf);
    const size = statSync(out).size;
    // Decode the very screenshot in the page and measure its spread.
    const variance = await page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/jpeg;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 160; c.height = 90;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, 160, 90);
      const px = ctx.getImageData(0, 0, 160, 90).data;
      let sum = 0, sum2 = 0, n = 0;
      for (let i = 0; i < px.length; i += 16) { sum += px[i]; sum2 += px[i] * px[i]; n += 1; }
      return Math.round(Math.sqrt(sum2 / n - (sum / n) ** 2));
    }, buf.toString('base64'));
    report(`shot ${shot.name}: ready, >20KiB, non-blank`, size > 20480 && variance > 8, `${(size / 1024).toFixed(0)}KiB variance=${variance}`);
  }

  report('console: zero errors / pageerrors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  report('playtest completed without an uncaught error', false, String(e).slice(0, 300));
}

await browser.close();
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed`);
if (failed) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
console.log('PLAYTEST PASS');
