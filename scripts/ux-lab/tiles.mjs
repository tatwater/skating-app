/**
 * Loaded into the web server's process by `serve.sh` (`node --import`). Dev's map buckets answer a browser
 * only at the origins their CORS policy lists, and the lab's port isn't one, so the lab's build asks
 * this port for its map files instead and they are passed through untouched: GET and HEAD, ranges
 * included, from the hosts `serve.sh` names and the label fonts', and nowhere else.
 */

import { createServer } from 'node:http';
import { Readable } from 'node:stream';

const PORT = Number(process.env.UXLAB_TILES_PORT ?? 4311);
const HOSTS = new Set([
  'tiles.gliapp.co',
  ...(process.env.UXLAB_TILE_HOSTS ?? '').split(' ').filter(Boolean),
]);
const KEEP = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
  'cache-control',
];

const server = createServer(async (req, res) => {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'range, if-match, if-none-match');
  res.setHeader(
    'access-control-expose-headers',
    'content-range, content-length, etag, accept-ranges',
  );
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  const [, first = '', ...rest] = (req.url ?? '').split('/');
  // `/f` is the label fonts' host, short so that its address fits where the real one was (`serve.sh`).
  const host = first === 'f' ? 'tiles.gliapp.co' : first;
  if (!HOSTS.has(host) || (req.method !== 'GET' && req.method !== 'HEAD')) {
    return res.writeHead(404).end();
  }
  const gone = new AbortController();
  res.on('close', () => gone.abort());
  try {
    const headers = {};
    for (const name of ['range', 'if-match', 'if-none-match']) {
      if (req.headers[name]) headers[name] = req.headers[name];
    }
    const from = await fetch(`https://${host}/${rest.join('/')}`, {
      method: req.method,
      // As stored: a re-compressed body would no longer match its range.
      headers: { ...headers, 'accept-encoding': 'identity' },
      signal: gone.signal,
    });
    for (const name of KEEP) {
      const value = from.headers.get(name);
      if (value !== null) res.setHeader(name, value);
    }
    res.writeHead(from.status);
    if (from.body === null) return res.end();
    Readable.fromWeb(from.body)
      .on('error', () => res.destroy())
      .pipe(res);
  } catch {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  }
});
server.listen(PORT, 'localhost');

// The web server shuts itself down on these; this port must not hold the process open after it.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    server.close();
    server.closeAllConnections();
  });
}
