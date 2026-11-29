// OVERUNDER v2 entrypoint for make.fun bounty make-minecraft-01.
//
// Node 22, standard library only. Run with `node main.ts` (erasable TypeScript, no flags).
// It copies the finished game/ and screenshots/ folders next to this file into the output
// directory (MAKEFUN_OUTPUT_DIR, or /output) and writes the make.fun dossier there using the
// vendored library in ./vendor/makefun-game.ts.

import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';

/** The directory this file lives in: the entry root that holds game/, screenshots/ and vendor/. */
const here = dirname(fileURLToPath(import.meta.url));

/** Where the submission is assembled: MAKEFUN_OUTPUT_DIR when set, else /output. */
const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(output, { recursive: true });

// The game and its renders are handed in as they are: static files a browser loads offline.
for (const folder of ['game', 'screenshots']) {
  cpSync(join(here, folder), join(output, folder), { recursive: true });
}

// The gates the bounty's scorer runs this same library with. Only text_max_bytes shapes the
// dossier's bytes; the other caps can only refuse an oversized entry, so passing them too makes
// this program fail exactly where the scorer would.
const dossier = buildDossier(output, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
});

writeFileSync(join(output, 'dossier.json'), dossier);

console.log(`dossier written: ${join(output, 'dossier.json')} (${dossier.length} bytes)`);
