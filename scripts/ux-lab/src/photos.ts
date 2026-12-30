/** Six pictures nobody could take for real: drawn here, each saying it is a test, sized like a phone's. */

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { type Shot, withExif } from './exif';

export const PHOTO_COUNT = 6;

/** Run in the page, as text: it draws photo `n` and answers its JPEG in base64. */
const DRAW = `async (n, width, height) => {
  const c = new OffscreenCanvas(width, height);
  const g = c.getContext('2d');
  let a = n * 7919;
  const random = () => ((a = (a * 16807) % 2147483647) / 2147483647);
  const hue = (n * 57) % 360;
  const sky = g.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, 'hsl(' + hue + ' 45% 80%)');
  sky.addColorStop(1, 'hsl(' + hue + ' 40% 45%)');
  g.fillStyle = sky;
  g.fillRect(0, 0, width, height);
  g.lineCap = 'round';
  for (let i = 0; i < 900; i++) {
    g.strokeStyle = 'hsl(' + (hue + random() * 40) + ' 40% ' + (40 + random() * 50) + '% / 0.5)';
    g.lineWidth = 1 + random() * 14;
    g.beginPath();
    let x = random() * width;
    let y = random() * height;
    g.moveTo(x, y);
    for (let k = 0; k < 6; k++) g.lineTo((x += (random() - 0.5) * 600), (y += (random() - 0.5) * 300));
    g.stroke();
  }
  g.fillStyle = 'rgb(255 255 255 / 0.88)';
  g.fillRect(0, height * 0.34, width, height * 0.32);
  g.fillStyle = '#111';
  g.textAlign = 'center';
  g.font = '700 ' + Math.round(height * 0.13) + 'px sans-serif';
  g.fillText('TEST IMAGE ' + n, width / 2, height * 0.5);
  g.font = '400 ' + Math.round(height * 0.05) + 'px sans-serif';
  g.fillText('Drawn by the UX lab. Not a real place.', width / 2, height * 0.6);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let out = '';
  for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(out);
}`;

export async function makePhotos(dir: string, shots: readonly Shot[]): Promise<string[]> {
  mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const files: string[] = [];
    for (let n = 1; n <= PHOTO_COUNT; n++) {
      // Landscape and portrait, as a hand would hold a phone.
      const [w, h] = n % 3 === 0 ? [3024, 4032] : [4032, 3024];
      const drawn = (await page.evaluate(`(${DRAW})(${n}, ${w}, ${h})`)) as string;
      const file = join(dir, `test-photo-${n}.jpg`);
      writeFileSync(file, withExif(Buffer.from(drawn, 'base64'), shots[n - 1] ?? {}));
      files.push(file);
    }
    return files;
  } finally {
    await browser.close();
  }
}
