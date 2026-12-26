#!/usr/bin/env node
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { realpathSync } from 'node:fs';
import { projectLive, overlayVersion } from './dist/index.js';

const assets = new Map([
  ['/', ['text/html', 'viewer.html']],
  ['/viewer.js', ['text/javascript', 'viewer.js']],
  ['/dist/index.js', ['text/javascript', 'dist/index.js']],
].map(([route, [type, file]]) => [route, [type, readFileSync(new URL(file, import.meta.url))]]));

export async function startProxy({ origin, port = 0 } = {}) {
  if (origin && !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(origin)) throw Error('Expected a loopback origin');
  const key = randomBytes(32).toString('hex');
  const clients = new Map();
  const server = createServer((req, res) => {
    const host = '127.0.0.1:' + server.address().port;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
    if (req.headers.host !== host) return res.writeHead(403).end();
    const from = req.headers.origin;
    if (from && from !== 'http://' + host) {
      if (from !== origin || req.url !== '/v1/events') return res.writeHead(403).end();
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET');
      if (req.method === 'OPTIONS') return res.writeHead(204).end();
    }
    if (req.method !== 'GET') return res.writeHead(405).end();
    const asset = assets.get(req.url);
    if (asset) return res.writeHead(200, { 'Content-Type': asset[0] + '; charset=utf-8' }).end(asset[1]);
    if (req.url !== '/v1/events') return res.writeHead(404).end();
    if (req.headers.authorization !== 'Bearer ' + key) return res.writeHead(401).end();
    if (clients.size >= 16) return res.writeHead(503).end();
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.flushHeaders();
    const queue = [];
    clients.set(res, queue);
    res.on('drain', () => {
      while (queue.length && !res.destroyed) {
        if (!res.write(queue.shift())) break;
      }
    });
    res.on('close', () => clients.delete(res));
  });
  server.maxConnections = 48;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  function send(line) {
    for (const [client, queue] of clients) {
      if (client.destroyed) continue;
      // A false write has already accepted the line. Queue only later lines
      // and cap memory independently for each persistently slow viewer.
      if (client.writableNeedDrain || queue.length) {
        if (queue.length >= 512) client.destroy();
        else queue.push(line);
      } else client.write(line);
    }
  }
  const heartbeat = setInterval(() => send('\n'), 15000);
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/#key=' + key,
    publish(input) {
      const frame = input?.topic === 'event.gap' && Number.isSafeInteger(input.data?.lost) && input.data.lost > 0
        ? { topic: 'event.gap', data: { lost: input.data.lost } } : projectLive(input);
      if (frame) send(JSON.stringify({ version: overlayVersion, ...frame }) + '\n');
    },
    close() {
      clearInterval(heartbeat);
      server.close();
      server.closeAllConnections();
      clients.clear();
    },
  };
}

async function main() {
  const [mode, origin, ...extra] = process.argv.slice(2);
  if (!['--stdin', '--demo'].includes(mode) || extra.length) {
    throw Error('Usage: tiktools-overlay --stdin|--demo [http://127.0.0.1:PORT]');
  }
  const proxy = await startProxy({ origin });
  // The URL is a read capability. Print only on the owner's local console.
  console.error('Private browser source (do not share): ' + proxy.url);
  if (mode === '--demo') {
    let n = 0;
    setInterval(() => proxy.publish({ topic: 'live.event', data: { event: {
      type: 'live.gift', id: 'sample-' + ++n, user: { nickname: 'Luna' },
      data: { giftName: 'Rose', repeatCount: n % 3 + 1 },
    } } }), 4000);
    return;
  }
  let pending = '';
  let dropping = false;
  let processed = 0;
  process.stdin.setEncoding('utf8');
  try {
    for await (const chunk of process.stdin) {
      const parts = chunk.split('\n');
      for (let i = 0; i < parts.length; i++) {
        if (!dropping) pending += parts[i];
        if (pending.length > 1048576) dropping = true;
        if (i === parts.length - 1) break;
        if (!dropping && pending) {
          try { proxy.publish(JSON.parse(pending)); } catch { /* Ignore malformed host lines. */ }
        }
        if (++processed % 32 === 0) await new Promise(resolve => setImmediate(resolve));
        pending = '';
        dropping = false;
      }
    }
  } finally {
    proxy.close();
  }
}

if (process.argv[1] && pathToFileURL(realpathSync(process.argv[1])).href === import.meta.url) await main();
