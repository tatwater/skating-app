#!/usr/bin/env node
// Check the map's lettering as a browser gets it, from outside: every stack the website names
// (`HOSTED_GLYPH_STACKS` in apps/web/src/lib/mapFonts.ts) fetched whole from `GLYPHS_URL` and
// compared with the digest recorded there, and a ranged request for one file of each stack from
// each origin the bucket allows answering 206 with that origin's allow line. Reads only; run it
// after an upload and before the pull request that points the website at a new folder merges.
//
//   node scripts/basemap/glyphs/check.mjs
//
// Not part of CI: it needs the network, and the files are uploaded by hand (../README.md, "4.").
import { createHash } from 'node:crypto';
import { GLYPHS_URL, HOSTED_GLYPH_STACKS } from '../../../apps/web/src/lib/mapFonts.ts';

/** The bucket's allowed origins that read the fonts (runbook step 1.1). */
const ORIGINS = [
  'https://skate.report',
  'https://skating-app-eight.vercel.app',
  'http://localhost:3000',
];
const RANGES = Array.from({ length: 256 }, (_, i) => `${i * 256}-${i * 256 + 255}`);
const urlOf = (stack, range) =>
  GLYPHS_URL.replace('{fontstack}', encodeURIComponent(stack)).replace('{range}', range);

const failures = [];
const fail = (message) => {
  failures.push(message);
  console.log(`  FAIL ${message}`);
};

for (const [stack, digest] of Object.entries(HOSTED_GLYPH_STACKS)) {
  const bodies = new Array(RANGES.length);
  const types = new Set();
  for (let i = 0; i < RANGES.length; i += 16) {
    await Promise.all(
      RANGES.slice(i, i + 16).map(async (range, k) => {
        const res = await fetch(urlOf(stack, range));
        if (res.status !== 200) fail(`${stack}/${range}.pbf answered ${res.status}`);
        types.add(res.headers.get('content-type'));
        bodies[i + k] = Buffer.from(await res.arrayBuffer());
      }),
    );
  }
  const got = createHash('sha256').update(Buffer.concat(bodies)).digest('hex');
  console.log(
    `${stack}: 256 files, ${[...types].join(', ')}, digest ${got === digest ? 'matches' : 'DIFFERS'}`,
  );
  if (got !== digest) fail(`${stack}: digest ${got}, recorded ${digest}`);
  if (types.size !== 1 || !types.has('application/x-protobuf')) {
    fail(`${stack}: content types ${[...types].join(', ')}`);
  }
  for (const origin of ORIGINS) {
    const res = await fetch(urlOf(stack, '0-255'), {
      headers: { Origin: origin, Range: 'bytes=0-99' },
    });
    const allow = res.headers.get('access-control-allow-origin');
    await res.arrayBuffer();
    console.log(`  ${origin}: ${res.status}, allow ${allow ?? 'none'}`);
    if (res.status !== 206 || allow !== origin)
      fail(`${stack} from ${origin}: ${res.status}, ${allow}`);
  }
}

for (const license of ['Saira-OFL.txt', 'Noto-OFL.txt']) {
  const res = await fetch(new URL(`../${license}`, urlOf('x', '0-255')));
  console.log(`${license}: ${res.status}`);
  if (res.status !== 200) fail(`${license} answered ${res.status}`);
}

if (failures.length > 0) {
  console.log(`\n${failures.length} failed`);
  process.exit(1);
}
console.log('\nAll present, as recorded, and readable from every allowed origin.');
