/**
 * The lab's own pages, on this machine only. When a hand does something odd in the app, doing it here says
 * whether the hand is at fault or the app.
 *
 * - any path: a bare map, a panel, a place to drop a file, and every way out of the app there is;
 * - `/still`: a page that can't scroll and answers the wheel slowly, as the app's lake page can;
 * - `/device`: a page that says what it knows of its signal, its socket, which way up it is and when it was
 *   pressed, and a server that counts what it heard;
 * - `/services`: what it gets from two hosts that stand in for the app's sign-in service and its data server;
 * - `/crash`: drawn by the web app's own React, with a crash screen for the whole of it and one for its page
 *   alone; `/crash?silent` has nothing to show for a crash;
 * - `/tab`: a second page of the "app", to open in a tab;
 * - `/outside`: a page with an email box. The same server under its other name, `localhost`, is another
 *   origin, so it stands in for somebody else's sign-in; `/away` sends a page there, and `/later` opens it by itself after two seconds;
 * - `/broken`: never answers.
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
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

/** Each thing it knows is the name of a button, which `targets` lists. */
const DEVICE = plain(
  'What the device says',
  `<style>button, input { display: block; box-sizing: border-box; height: 30px; width: 340px; margin: 6px }</style>
  <input id="note" aria-label="A note" />
  <button id="say">Say</button><button id="first">First</button><button id="second">Second</button>
  <button id="signal"></button><button id="socket">Socket: none</button><button id="heard">Heard: 0</button>
  <button id="asked">Ask</button><button id="way"></button><button id="focus"></button><script>
  const at = (id) => document.getElementById(id);
  const note = at('note');
  note.oninput = () => note.setAttribute('aria-label', 'A note: ' + note.value);
  let socket;
  const connect = () => {
    socket = new WebSocket(location.href.replace('http', 'ws'));
    socket.onopen = () => { at('socket').textContent = 'Socket: open'; };
    socket.onmessage = (e) => { at('heard').textContent = 'Heard: ' + e.data; };
    socket.onclose = (e) => { at('socket').textContent = 'Socket: closed ' + e.code + ', state ' + e.target.readyState; };
  };
  const signal = () => { at('signal').textContent = 'Signal: ' + (navigator.onLine ? 'on' : 'off'); };
  addEventListener('offline', signal);
  addEventListener('online', () => { signal(); connect(); });
  at('say').onclick = () => socket.send('x');
  at('asked').onclick = () => fetch('/tab').then(() => 'answered', () => 'failed')
    .then((how) => { at('asked').textContent = 'Ask: ' + how; });
  let turns = 0;
  const way = () => {
    at('way').textContent = screen.orientation.type + ' ' + innerWidth + ' by ' + innerHeight + ', turned ' + turns;
    at('focus').textContent = 'Focus: ' + document.activeElement.id;
  };
  screen.orientation.addEventListener('change', () => { turns += 1; way(); });
  addEventListener('resize', way);
  addEventListener('focusin', way);
  let landed = 0;
  at('first').onpointerdown = (e) => { landed = e.timeStamp; };
  at('second').onpointerdown = (e) => { at('second').textContent = 'Second: ' + Math.round(e.timeStamp - landed) + ' ms after'; };
  at('second').ondblclick = () => { at('second').textContent += ', double'; };
  signal(); way(); connect();
  </script>`,
);

/** The data server's socket is opened again a moment after it closes, as the app's is. */
const SERVICES = plain(
  'What it gets from each service',
  `<style>button { display: block; box-sizing: border-box; height: 30px; width: 340px; margin: 6px }</style>
  <button id="signal"></button><button id="signin">Sign-in</button><button id="data">Data</button>
  <button id="app">App</button><button id="socket">Socket: none</button><button id="opened"></button>
  <button id="heard">Say</button><script>
  const at = (id) => document.getElementById(id);
  const from = { signin: '//signin.localhost:' + location.port, data: '//data.localhost:' + location.port, app: '' };
  for (const [id, host] of Object.entries(from)) {
    const name = at(id).textContent;
    at(id).onclick = () => fetch(host + '/tab').then(() => 'answered', () => 'failed')
      .then((how) => { at(id).textContent = name + ': ' + how; });
  }
  let socket, opened = 0;
  const connect = () => {
    socket = new WebSocket('ws:' + from.data);
    if (socket.readyState !== 0) at('opened').textContent = 'Born in state ' + socket.readyState;
    socket.onopen = () => { opened += 1; at('socket').textContent = 'Socket: open'; at('opened').textContent = 'Opened: ' + opened; };
    socket.onmessage = (e) => { at('heard').textContent = 'Heard: ' + e.data; };
    socket.onclose = (e) => { at('socket').textContent = 'Socket: closed ' + e.code; setTimeout(connect, 300); };
  };
  at('heard').onclick = () => { if (socket.readyState === 1) socket.send('x'); };
  at('signal').textContent = 'Signal: ' + (navigator.onLine ? 'on' : 'off');
  addEventListener('offline', () => { at('signal').textContent = 'Signal: off'; });
  connect();
  </script>`,
);

/**
 * A page with what a crash must leave alone: what was typed outside what React draws, a socket, and the
 * page itself, which was loaded once. The whole app counts its presses in itself, and so does the page.
 */
const CRASH = plain(
  'Crash',
  `<style>button { display: block; box-sizing: border-box; height: 30px; width: 340px; margin: 6px }</style>
  <button id="kept">Kept: 0</button><button id="socket">Socket: none</button><div id="root"></div>
  <script src="/react.js"></script><script>
  const { createElement: h, Component, useState } = React;
  const at = (id) => document.getElementById(id);
  let kept = 0;
  at('kept').onclick = () => { kept += 1; at('kept').textContent = 'Kept: ' + kept; };
  const socket = new WebSocket(location.href.replace('http', 'ws'));
  socket.onopen = () => { at('socket').textContent = 'Socket: open'; };
  socket.onclose = () => { at('socket').textContent = 'Socket: closed'; };
  class Boundary extends Component {
    state = { error: null };
    static getDerivedStateFromError(error) { return { error }; }
    render() {
      const { title, children } = this.props;
      if (!this.state.error) return children;
      if (location.search === '?silent') return null;
      return h('section', null, h('h1', null, title),
        h('button', { onClick: () => this.setState({ error: null }) }, 'Try again'));
    }
  }
  // The router's keeps what it caught in a list.
  class RouteBoundary extends Boundary {
    static getDerivedStateFromError(error) { return { error: [error] }; }
  }
  function Counter({ name }) {
    const [n, setN] = useState(0);
    return h('button', { onClick: () => setN(n + 1) }, name + ': ' + n);
  }
  function App() {
    const [n, setN] = useState(0);
    return h('div', null, h('button', { onClick: () => setN(n + 1) }, 'App: ' + n),
      h(RouteBoundary, { title: 'The page broke', errorComponent: true }, h(Counter, { name: 'Page' })));
  }
  ReactDOM.createRoot(at('root')).render(h(Boundary, { title: 'Everything broke' }, h(App)));
  </script>`,
);

/** The React the web app is built with, for `/crash`: its own files, in the order they need each other. */
async function reactOf(): Promise<string> {
  const web = new URL('../../../apps/web/package.json', import.meta.url);
  const from = (name: string, by: string | URL = web) =>
    createRequire(by).resolve(`${name}/package.json`);
  const dom = from('react-dom');
  const files = [
    ['react', from('react'), 'react.production.js'],
    ['scheduler', from('scheduler', dom), 'scheduler.production.js'],
    ['react-dom', dom, 'react-dom.production.js'],
    ['client', dom, 'react-dom-client.production.js'],
  ] as const;
  const parts = files.map(async ([name, home, file]) => {
    const code = await readFile(join(dirname(home), 'cjs', file), 'utf8');
    return `((exports) => {${code}\n})(made['${name}'] = {});`;
  });
  return `const made = {}; const require = (name) => made[name];
${(await Promise.all(parts)).join('\n')}
const React = made.react; const ReactDOM = made.client;`;
}

/** A socket for those pages: it answers every message with how many it has heard from anyone. */
function answerSockets(server: Server): void {
  let heard = 0;
  server.on('upgrade', (req, socket) => {
    const key = `${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`;
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key).digest('base64')}\r\n\r\n`,
    );
    socket.on('error', () => {});
    socket.on('data', (frame: Buffer) => {
      // Text, from a page that sends one short message at a time. Anything else is it closing.
      if (((frame[0] ?? 0) & 0x0f) !== 1) return void socket.end();
      heard += 1;
      const said = Buffer.from(String(heard));
      socket.write(Buffer.concat([Buffer.from([0x81, said.length]), said]));
    });
  });
}

/** Serves the pages until the process ends, and answers their address. */
export async function serveControl(): Promise<string> {
  const maplibre = dirname(fileURLToPath(import.meta.resolve('maplibre-gl')));
  const page = fileURLToPath(new URL('./control.html', import.meta.url));
  const server = createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    const { port } = server.address() as AddressInfo;
    const outside = `http://localhost:${port}/outside`;
    // The two services are other origins of this same server.
    res.setHeader('access-control-allow-origin', '*');
    const html = (body: string) => res.writeHead(200, { 'content-type': 'text/html' }).end(body);
    if (pathname === '/still') return html(STILL);
    if (pathname === '/device') return html(DEVICE);
    if (pathname === '/services') return html(SERVICES);
    if (pathname === '/crash') return html(CRASH);
    if (pathname === '/react.js') {
      return void reactOf().then(
        (code) => res.writeHead(200, { 'content-type': TYPES['.mjs'] ?? '' }).end(code),
        () => res.writeHead(500).end(),
      );
    }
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
  answerSockets(server);
  await new Promise<void>((up) => server.listen(0, '127.0.0.1', up));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
