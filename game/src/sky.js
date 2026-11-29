// The day/night cycle: one clock drives the sun's path, three blended palettes (day, dusk,
// night) for zenith, horizon, fog and ambient light, and the drifting cloud slabs that make
// the floating islands read as high places.

import { DAY_LENGTH } from './config.js';
import { makeRng } from './noise.js';

const PALETTES = {
  day: {
    zenith: [0.24, 0.5, 0.83],
    horizon: [0.72, 0.88, 0.97],
    sun: [1.0, 0.96, 0.84],
    fog: [0.75, 0.87, 0.95],
    cloud: [1.0, 1.0, 1.0],
    ambient: 1.0,
  },
  dusk: {
    zenith: [0.24, 0.28, 0.52],
    horizon: [0.96, 0.6, 0.4],
    sun: [1.0, 0.7, 0.4],
    fog: [0.83, 0.6, 0.48],
    cloud: [0.98, 0.8, 0.7],
    ambient: 0.74,
  },
  night: {
    zenith: [0.015, 0.03, 0.09],
    horizon: [0.08, 0.12, 0.24],
    sun: [0.6, 0.7, 0.95],
    fog: [0.06, 0.08, 0.16],
    cloud: [0.2, 0.24, 0.35],
    ambient: 0.46,
  },
};

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** The sky state for a moment of the clock: colours, ambient light and the sun's direction. */
export function skyState(clock) {
  const phase = (clock / DAY_LENGTH) * Math.PI * 2 + 0.95;
  const height = Math.sin(phase);
  const wDay = smoothstep(0.04, 0.5, height);
  const wNight = smoothstep(-0.04, -0.42, height);
  const wDusk = Math.max(0, 1 - wDay - wNight);
  const total = wDay + wNight + wDusk || 1;
  const blend = (key) => [
    (PALETTES.day[key][0] * wDay + PALETTES.dusk[key][0] * wDusk + PALETTES.night[key][0] * wNight) / total,
    (PALETTES.day[key][1] * wDay + PALETTES.dusk[key][1] * wDusk + PALETTES.night[key][1] * wNight) / total,
    (PALETTES.day[key][2] * wDay + PALETTES.dusk[key][2] * wDusk + PALETTES.night[key][2] * wNight) / total,
  ];
  const dx = Math.cos(phase) * 0.92;
  const dy = height;
  const dz = 0.38;
  const len = Math.hypot(dx, dy, dz) || 1;
  const night = smoothstep(0.1, -0.18, height);
  return {
    phase,
    sunDir: [dx / len, dy / len, dz / len],
    zenith: blend('zenith'),
    horizon: blend('horizon'),
    sunColor: mix(PALETTES.night.sun, blend('sun'), 1 - night * 0.55),
    fog: blend('fog'),
    cloud: blend('cloud'),
    ambient: (PALETTES.day.ambient * wDay + PALETTES.dusk.ambient * wDusk + PALETTES.night.ambient * wNight) / total,
    night,
    /** How strongly the dusk palette dominates, for the sky's ember band. */
    dusk: wDusk / total,
    daylight: Math.max(0, wDay / total),
    daytime: height > 0.02,
    clockFraction: ((clock / DAY_LENGTH) % 1 + 1) % 1,
  };
}

/** Is the sun up? Used by mob spawning and by the HUD's clock. */
export function isDaytime(clock) {
  return Math.sin((clock / DAY_LENGTH) * Math.PI * 2 + 0.95) > 0;
}

/** The clock label for the HUD: Dawn, Morning, Noon, Dusk or Night. */
export function clockLabel(clock) {
  const h = Math.sin((clock / DAY_LENGTH) * Math.PI * 2 + 0.95);
  if (h > 0.72) return 'High sun';
  if (h > 0.2) return 'Daylight';
  if (h > -0.08) return 'Sunset';
  if (h > -0.35) return 'Dusk';
  return 'Night';
}

/** A cloud field that drifts slowly west to east and wraps around the world. */
export function createClouds(seed) {
  const rng = makeRng(seed ^ 0x51ed270b);
  const clouds = [];
  for (let i = 0; i < 26; i += 1) {
    clouds.push({
      x: rng() * 300 - 70,
      y: 97 + rng() * 13,
      z: rng() * 300 - 70,
      w: 12 + rng() * 30,
      h: 1.6 + rng() * 2.4,
      d: 9 + rng() * 20,
      yaw: rng() * Math.PI,
      speed: 0.35 + rng() * 0.5,
    });
  }
  return {
    list: clouds,
    update(dt) {
      for (const c of clouds) {
        c.x += c.speed * dt;
        if (c.x > 235) c.x = -75;
      }
    },
  };
}
