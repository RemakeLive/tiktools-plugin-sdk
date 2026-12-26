import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { startProxy } from '../local.mjs';
import { connectOverlay, localSource, overlayEvent, parseAlert, projectLive, webViewSource } from '../dist/index.js';

const event = { id: 'e1', type: 'live.gift', user: { nickname: 'Luna', token: 'private' },
  data: { giftName: 'Rose', repeatCount: 2, raw: 'private' } };
const frame = { topic: 'live.event', data: { event } };
test('only fresh display data reaches the renderer', () => {
  assert.ok(projectLive(frame));
  assert.ok(!JSON.stringify(projectLive(frame)).includes('private'));
  for (const invalid of [null, {}, { ...frame, topic: 'settings' },
    { ...frame, data: { event: { ...event, data: { isHistory: true } } } },
    { ...frame, data: { event, eventType: 'live.chat' } }]) assert.equal(projectLive(invalid), undefined);
  const alert = { document: 'main', text: 'Hi', durationMs: 3000, eventId: 'a' };
  assert.deepEqual(parseAlert(alert), alert);
  assert.equal(parseAlert({ ...alert, document: '../main' }), undefined);
  assert.equal(parseAlert({ ...alert, durationMs: -1 }), undefined);
});
test('WebView deduplicates and releases subscriptions', () => {
  const target = new EventTarget();
  const seen = [];
  const stop = connectOverlay(webViewSource(target), s => seen.push(s));
  const fire = () => target.dispatchEvent(new CustomEvent(overlayEvent, { detail: frame }));
  fire();
  fire();
  stop();
  stop();
  fire();
  assert.deepEqual(seen, [{ id: 'e1', name: 'gift', data: { name: 'Luna', message: '', gift: 'Rose', count: 2 } }]);
});
test('loopback filters requests and forwards scoped, read-only frames', { timeout: 5000 }, async t => {
  const proxy = await startProxy();
  t.after(() => proxy.close());
  const url = new URL(proxy.url);
  const endpoint = url.origin + '/v1/events';
  const authorization = 'Bearer ' + url.hash.slice(5);
  assert.throws(() => localSource(proxy.url.replace('127.0.0.1', 'example.org')));
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, { headers: { origin: 'https://example.org', authorization } })).status, 403);
  assert.equal((await fetch(endpoint, { method: 'POST', headers: { authorization } })).status, 405);
  const lost = [];
  const received = new EventTarget();
  const source = localSource(proxy.url, state => {
    if (state === 'connected') {
      proxy.publish({ topic: 'event.gap', data: { lost: 3 } });
      proxy.publish(frame);
    }
  }, n => lost.push(n));
  const done = once(received, 'gift');
  const stop = connectOverlay(source, s => received.dispatchEvent(new CustomEvent(s.name, { detail: s })));
  t.after(stop);
  const [gift] = await done;
  assert.equal(gift.detail.data.gift, 'Rose');
  assert.deepEqual(lost, [3]);
});

test('canonical subscriptions stay distinct from joins carrying a provider action', () => {
  const target = new EventTarget();
  const seen = [];
  const stop = connectOverlay(webViewSource(target), signal => seen.push(signal.name));
  for (const type of ['live.join', 'live.subscription']) {
    const detail = { topic: 'live.event', data: { event: { type, id: type, data: { action: 3 } } } };
    target.dispatchEvent(new CustomEvent(overlayEvent, { detail }));
  }
  stop();
  assert.deepEqual(seen, ['join', 'subscribe']);
});

test('an active reader receives a burst in order across the drain boundary', { timeout: 5000 }, async t => {
  const proxy = await startProxy();
  t.after(() => proxy.close());
  const events = new EventTarget();
  const done = once(events, 'complete');
  const ids = [];
  const source = localSource(proxy.url, state => {
    if (state !== 'connected') return;
    for (let n = 0; n < 300; n++) {
      proxy.publish({ topic: 'live.event', data: { event: { ...event, id: String(n) } } });
    }
  });
  const stop = connectOverlay(source, signal => {
    ids.push(signal.id);
    if (ids.length === 300) events.dispatchEvent(new Event('complete'));
  });
  t.after(stop);
  await done;
  assert.deepEqual(ids, Array.from({ length: 300 }, (_, n) => String(n)));
});
