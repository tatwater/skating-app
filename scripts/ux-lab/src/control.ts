/**
 * The lab's own page: a bare map, a panel and a place to drop a file, on this machine only. When a hand
 * does something odd in the app, doing it here says whether the hand is at fault or the app.
 */

import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.mjs': 'text/javascript',
};

/** Serves the page until the process ends, and answers its address. */
export async function serveControl(): Promise<string> {
  const maplibre = dirname(fileURLToPath(import.meta.resolve('maplibre-gl')));
  const page = fileURLToPath(new URL('./control.html', import.meta.url));
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    const file = pathname.startsWith('/maplibre/') ? join(maplibre, basename(pathname)) : page;
    readFile(file).then(
      (body) => res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? '' }).end(body),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise<void>((up) => server.listen(0, '127.0.0.1', up));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
