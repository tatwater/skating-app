/**
 * The lab's own pages, on this machine only. When a hand does something odd in the app, doing it here says
 * whether the hand is at fault or the app.
 *
 * - any path: a bare map, a panel, a place to drop a file, and every way out of the app there is;
 * - `/still`: a page that can't scroll and answers the wheel slowly, as the app's lake page can;
 * - `/tab`: a second page of the "app", to open in a tab;
 * - `/outside`: a page with an email box. The same server under its other name, `localhost`, is another
 *   origin, so it stands in for somebody else's sign-in; `/away` sends a page there, and `/later` opens it by itself after two seconds;
 * - `/broken`: never answers.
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

const plain = (title: string, body: string) =>
  `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width" /><title>${title}</title>${body}`;

/** Rows 20 px tall that say which was pressed, on a page exactly as tall as the screen. */
const STILL = plain(
  'Can’t scroll',
  `<style>body { margin: 0; background: #cde } #rows { height: 100dvh; overflow: hidden }
  button { display: block; box-sizing: border-box; height: 20px; width: 300px }</style>
  <div id="rows"></div><script>
  for (let i = 0; i < 60; i++) {
    const row = document.createElement('button');
    row.textContent = 'row ' + i;
    row.onclick = () => { document.title = 'pressed ' + i; history.replaceState(null, '', '#' + i); };
    document.getElementById('rows').append(row);
  }
  let last = 0;
  addEventListener('wheel', () => {
    const now = performance.now();
    if (now - last > 800) while (performance.now() - now < 500);
    last = performance.now();
  }, { passive: false });
  </script>`,
);

/** Serves the pages until the process ends, and answers their address. */
export async function serveControl(): Promise<string> {
  const maplibre = dirname(fileURLToPath(import.meta.resolve('maplibre-gl')));
  const page = fileURLToPath(new URL('./control.html', import.meta.url));
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    const { port } = server.address() as AddressInfo;
    const outside = `http://localhost:${port}/outside`;
    const html = (body: string) => res.writeHead(200, { 'content-type': 'text/html' }).end(body);
    if (pathname === '/still') return html(STILL);
    if (pathname === '/tab') return html(plain('The app’s own tab', '<p>The app’s own tab</p>'));
    if (pathname === '/outside') {
      return html(plain('Outside', '<label>Email <input type="email" autofocus /></label>'));
    }
    if (pathname === '/later') {
      return html(
        plain('Later', `<p>Later</p><script>setTimeout(() => open('${outside}'), 2000)</script>`),
      );
    }
    if (pathname === '/broken') return void req.socket.destroy();
    if (pathname === '/away') return res.writeHead(302, { location: outside }).end();
    const file = pathname.startsWith('/maplibre/') ? join(maplibre, basename(pathname)) : page;
    readFile(file).then(
      (body) => res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? '' }).end(body),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise<void>((up) => server.listen(0, '127.0.0.1', up));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
