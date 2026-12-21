import { afterEach, expect, mock, spyOn, test } from 'bun:test';

import { createBrokerClient, PluginBroker } from '../../packages/plugin-ui/src/broker.ts';
import { registerPluginGuide } from '../../packages/plugin-ui/src/guides.ts';

type BrokerMessageEvent = {
  data: unknown;
  origin?: string;
  source?: unknown;
};

type BrokerMessageListener = (event: BrokerMessageEvent) => void;

type FakeWindow = {
  parent: unknown;
  tiktools?: unknown;
  location?: { href: string };
  addEventListener: (type: string, listener: BrokerMessageListener) => void;
  removeEventListener: (type: string, listener: (event: { data: unknown }) => void) => void;
  postToParent?: (message: unknown) => void;
};

const realWindow: unknown = Reflect.get(globalThis, 'window');

afterEach(() => {
  Reflect.set(globalThis, 'window', realWindow);
});

function installWindow(fake: FakeWindow): void {
  Reflect.set(globalThis, 'window', fake);
}

function listenersOf(fake: FakeWindow): BrokerMessageListener[] {
  const collected: BrokerMessageListener[] = [];
  fake.addEventListener = (_type, listener) => {
    collected.push(listener);
  };
  return collected;
}

function nativeTikTools() {
  return {
    settings: {
      get: async () => ({ voice: 'M1' }),
      set: async (values: Record<string, unknown>) => values,
    },
    actions: {
      execute: async (action: string) => ({
        actionType: action,
        ok: true,
        summary: 'spoken',
        logs: new Array<string>(),
        durationMs: 1,
        error: null,
      }),
    },
    options: {
      get: async () => ({ options: [], selected: null }),
    },
    events: {
      subscribe: () => () => undefined,
    },
    host: {
      locale: async () => 'en',
      theme: async () => 'dark',
    },
  };
}

test('native injection wins over every other transport', async () => {
  const posted: unknown[] = [];
  const parent = { postMessage: (message: unknown) => posted.push(message) };
  const fake: FakeWindow = {
    parent,
    tiktools: nativeTikTools(),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  installWindow(fake);

  const broker = new PluginBroker();
  expect(broker.transport()).toBe('native');
  expect(broker.usesNativeTransport()).toBe(true);
  expect(await broker.getSettings()).toEqual({ voice: 'M1' });
  expect(await broker.getLocale()).toBe('en');
  const outcome = await broker.executeAction('acme.demo.speak', { text: 'hi' });
  expect(outcome.ok).toBe(true);
  expect(posted).toHaveLength(0);
  broker.dispose();
});

test('embedded frame without native injection uses postMessage', async () => {
  const posted: Array<Record<string, unknown>> = [];
  const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
  const fake: FakeWindow = {
    parent,
    location: { href: 'http://127.0.0.1:39083/plugin.html' },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  const listeners = listenersOf(fake);
  installWindow(fake);

  const broker = new PluginBroker();
  expect(broker.transport()).toBe('iframe');
  expect(broker.usesNativeTransport()).toBe(false);

  const pending = broker.getSettings();
  expect(posted).toHaveLength(1);
  expect(posted[0]).toMatchObject({ apiVersion: 1, method: 'settings.get' });
  const id = posted[0]?.id;
  if (typeof id !== 'string') throw new Error('broker request has no string id');
  expect(listeners).toHaveLength(1);
  listeners[0]?.({ data: { apiVersion: 1, id, ok: true, result: { voice: 'F2' } }, origin: 'http://127.0.0.1:39083', source: parent });
  expect(await pending).toEqual({ voice: 'F2' });
  broker.dispose();
});


test('iframe broker ignores messages from another origin or source', async () => {
  const posted: Array<Record<string, unknown>> = [];
  const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
  const fake: FakeWindow = {
    parent,
    location: { href: 'http://127.0.0.1:39083/plugin.html' },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  const listeners = listenersOf(fake);
  installWindow(fake);

  const broker = new PluginBroker();
  const pending = broker.getSettings();
  const id = posted[0]?.id;
  if (typeof id !== 'string') throw new Error('broker request has no string id');
  listeners[0]?.({ data: { apiVersion: 1, id, ok: true, result: {} }, origin: 'https://evil.example', source: parent });
  listeners[0]?.({ data: { apiVersion: 1, id, ok: true, result: {} }, origin: 'http://127.0.0.1:39083', source: {} });
  const timeout = new Promise((resolve) => setTimeout(() => resolve('still-pending'), 20));
  expect(await Promise.race([pending, timeout])).toBe('still-pending');
  listeners[0]?.({ data: { apiVersion: 1, id, ok: true, result: { voice: 'F3' } }, origin: 'http://127.0.0.1:39083', source: parent });
  expect(await pending).toEqual({ voice: 'F3' });
  broker.dispose();
});

test('iframe broker accepts only the local-web frame origin and port', async () => {
  const posted: Array<Record<string, unknown>> = [];
  const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
  const fake: FakeWindow = {
    parent,
    location: { href: 'http://127.0.0.1:39083/plugin.html' },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  const listeners = listenersOf(fake);
  installWindow(fake);

  const broker = new PluginBroker();
  const pending = broker.getSettings();
  const id = posted[0]?.id;
  if (typeof id !== 'string') throw new Error('broker request has no string id');
  listeners[0]?.({
    data: { apiVersion: 1, id, ok: true, result: { voice: 'wrong port' } },
    origin: 'http://127.0.0.1:39084',
    source: parent,
  });
  listeners[0]?.({
    data: { apiVersion: 1, id, ok: true, result: { voice: 'M1' } },
    origin: 'http://127.0.0.1:39083',
    source: parent,
  });
  expect(await pending).toEqual({ voice: 'M1' });
  broker.dispose();
});

test('native debug requires the app-served origin for RPC and topic acknowledgments', async () => {
  for (const root of ['tiktools-plugin://app', 'http://tiktools-plugin.app']) {
    const origin = 'http://127.0.0.1:41327';
    const descriptor = `${root}/native_probe/__tiktools/native-dev-origin.js`;
    mock.module(descriptor, () => ({ default: origin }));
    const posted: Array<Record<string, unknown>> = [];
    const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
    const listeners = new Set<BrokerMessageListener>();
    const frame: FakeWindow = {
      parent,
      location: { href: `${root}/native_probe/index.html?parent=http://localhost:9` },
      addEventListener: (_, listener) => { listeners.add(listener); },
      removeEventListener: (_, listener) => { listeners.delete(listener); },
    };
    installWindow(frame);
    function reply(data: unknown, from = origin, source: unknown = parent): void {
      for (const listener of [...listeners]) listener({ source, origin: from, data });
    }
    const broker = new PluginBroker();
    const pending = broker.getSettings();
    const id = posted[0]?.id;
    expect(typeof id).toBe('string');
    const response = { apiVersion: 1, id, ok: true };
    reply({ ...response, result: { allowed: false } }, 'http://127.0.0.1:41328');
    reply({ ...response, result: { allowed: false } }, origin, {});
    reply({ ...response, result: { allowed: true } });
    expect(await pending).toEqual({ allowed: true });

    const editions: unknown[] = [];
    const stop = broker.subscribe('host.locale', (value) => editions.push(value));
    const subscribed = posted.find(({ method }) => method === 'events.subscribe');
    expect(typeof subscribed?.id).toBe('string');
    reply({ apiVersion: 1, id: subscribed?.id, ok: true });
    reply({ apiVersion: 1, event: 'host.locale', data: 'de' }, 'http://localhost:41327');
    reply({ apiVersion: 1, event: 'host.locale', data: 'es' });
    await Bun.sleep(0);
    expect(editions).toEqual(['es']);
    stop();
    const removed = posted.find(({ method }) => method === 'events.unsubscribe');
    expect(typeof removed?.id).toBe('string');
    reply({ apiVersion: 1, id: removed?.id, ok: true });
    await Bun.sleep(0);
    broker.dispose();
  }
});

test('missing or noncanonical native descriptor does not trust the loopback parent', async () => {
  mock.module('http://tiktools-plugin.app/invalid_probe/__tiktools/native-dev-origin.js', () => ({
    default: 'http://127.0.0.1:41327/path',
  }));
  for (const owner of ['missing_probe', 'invalid_probe']) {
    const posted: Array<Record<string, unknown>> = [];
    const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
    const frame: FakeWindow = {
      parent,
      location: { href: `http://tiktools-plugin.app/${owner}/index.html` },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    const listeners = listenersOf(frame);
    installWindow(frame);
    const broker = new PluginBroker();
    const pending = broker.getSettings();
    const settled = pending.then(() => 'accepted', (error: Error) => error.message);
    const data = { apiVersion: 1, id: posted[0]?.id, ok: true, result: {} };
    listeners[0]?.({ data, origin: 'http://127.0.0.1:41327', source: parent });
    expect(await Promise.race([settled, Bun.sleep(20).then(() => 'pending')])).toBe('pending');
    broker.dispose();
    expect(await settled).toBe('broker disposed');
  }
});

test('iframe broker accepts packaged shell host responses', async () => {
  for (const [href, origin] of [
    ['tiktools-plugin://app/tts/index.html', 'tiktools://app'],
    ['http://tiktools-plugin.app/tts/index.html', 'http://tiktools.app'],
    ['http://tiktools-plugin.app/tts/index.html', 'http://tiktools.localhost'],
  ] as const) {
    const posted: Array<Record<string, unknown>> = [];
    const parent = { postMessage: (message: Record<string, unknown>) => posted.push(message) };
    const fake: FakeWindow = {
      parent,
      location: { href },
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    const listeners = listenersOf(fake);
    installWindow(fake);

    const broker = new PluginBroker();
    const pending = broker.getSettings();
    const id = posted[0]?.id;
    if (typeof id !== 'string') throw new Error('broker request has no string id');
    listeners[0]?.({
      data: { apiVersion: 1, id, ok: true, result: { voice: 'not packaged' } },
      origin: 'http://127.0.0.1:39083',
      source: parent,
    });
    listeners[0]?.({
      data: { apiVersion: 1, id, ok: true, result: { voice: origin } },
      origin,
      source: parent,
    });
    expect(await pending).toEqual({ voice: origin });
    broker.dispose();
  }
});

test('top-level page with no native host fails explicitly and never self-posts', async () => {
  let posts = 0;
  const fake: FakeWindow & { postMessage: () => void } = {
    parent: undefined,
    tiktools: undefined,
    addEventListener: () => {
      throw new Error('must not listen when no host can answer');
    },
    removeEventListener: () => undefined,
    postMessage: () => {
      posts += 1;
    },
  };
  fake.parent = fake;
  installWindow(fake);

  const broker = new PluginBroker();
  expect(broker.transport()).toBe('unavailable');
  expect(broker.usesNativeTransport()).toBe(false);
  await expect(broker.getSettings()).rejects.toThrow('native plugin broker is unavailable');
  await expect(broker.getOptions('acme.demo.speak:voice')).rejects.toThrow(
    'native plugin broker is unavailable',
  );
  const unsubscribe = broker.subscribe('plugin.event', () => undefined);
  unsubscribe();
  expect(posts).toBe(0);
  broker.dispose();
});

test('partial native injection is rejected and stays explicit at top level', async () => {
  const fake: FakeWindow = {
    parent: undefined,
    tiktools: { settings: {}, actions: {}, options: {} },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  fake.parent = fake;
  installWindow(fake);

  const broker = new PluginBroker();
  expect(broker.transport()).toBe('unavailable');
  await expect(broker.getTheme()).rejects.toThrow('native plugin broker is unavailable');
  broker.dispose();
});

test('createBrokerClient builds a broker for the current window', () => {
  installWindow({ parent: undefined, tiktools: nativeTikTools(), addEventListener: () => undefined, removeEventListener: () => undefined });
  const broker = createBrokerClient();
  expect(broker).toBeInstanceOf(PluginBroker);
  expect(broker.transport()).toBe('native');
  broker.dispose();
});

test('native disposal releases every subscription but does not disturb another client', () => {
  const active = new Set<(event: string, data: unknown) => void>();
  const native = { ...nativeTikTools(), events: {
    subscribe(_topics: string[], listener: (event: string, data: unknown) => void) {
      active.add(listener);
      return () => { active.delete(listener); };
    },
  } };
  installWindow({ parent: undefined, tiktools: native, addEventListener: () => undefined, removeEventListener: () => undefined });
  const first = createBrokerClient();
  const second = createBrokerClient();
  const notifications: unknown[] = [];
  const cleanup = first.subscribe('plugin.status', () => notifications.push('first'));
  second.subscribe('plugin.status', (data) => notifications.push(data));
  first.dispose();
  cleanup();
  first.dispose();
  expect(active.size).toBe(1);
  for (const listener of active) listener('plugin.status', 'second');
  expect(notifications).toEqual(['second']);
  second.dispose();
  expect(active.size).toBe(0);
});

function iframeFixture() {
  const requests: Array<Record<string, unknown>> = [];
  const parent = { postMessage: (message: Record<string, unknown>) => requests.push(message) };
  const listeners = new Set<BrokerMessageListener>();
  const replied = new Set<string>();
  installWindow({
    parent,
    location: { href: 'http://127.0.0.1:39083/plugin.html' },
    addEventListener: (_name, listener) => { listeners.add(listener); },
    removeEventListener: (_name, listener) => { listeners.delete(listener); },
  });
  const dispatch = (data: Record<string, unknown>) => {
    for (const listener of listeners) listener({ data: { apiVersion: 1, ...data }, origin: 'http://127.0.0.1:39083', source: parent });
  };
  return {
    requests,
    respond(method: string, result: unknown, ok = true, error?: string) {
      const request = requests.find((entry) => entry.method === method && typeof entry.id === 'string' && !replied.has(entry.id));
      const id = request?.id;
      if (typeof id !== 'string') throw new Error(`No request for ${method}`);
      replied.add(id);
      dispatch({ id, result, ok, error });
    },
    event: (event: string, data: unknown) => dispatch({ event, data }),
  };
}

test('each iframe request resolves with its own response across instances', async () => {
  const host = iframeFixture();
  const first = createBrokerClient();
  const second = createBrokerClient();
  const settings = first.getSettings();
  const theme = second.getTheme();
  expect(new Set(host.requests.map((request) => request.id)).size).toBe(2);
  host.respond('host.theme', 'light');
  host.respond('settings.get', { voice: 'F2' });
  expect(await theme).toBe('light');
  expect(await settings).toEqual({ voice: 'F2' });
  first.dispose();
  second.dispose();
});

function subscribeMethods(host: ReturnType<typeof iframeFixture>): unknown[] {
  return host.requests.map((request) => request.method);
}

test('both broker module URLs share one acknowledged host topic in the frame', async () => {
  const host = iframeFixture();
  const first = createBrokerClient();
  const otherUrl = '../../packages/plugin-ui/src/broker.ts?legacy-copy';
  const { createBrokerClient: createOther } = await import(otherUrl) as typeof import('../../packages/plugin-ui/src/broker.ts');
  const second = createOther();
  expect(second).not.toBeInstanceOf(PluginBroker);
  const values: unknown[] = [];
  const cleanup = first.subscribe('plugin.status', () => values.push('first'));
  second.subscribe('plugin.status', (value) => values.push(value));
  first.dispose();
  cleanup();
  expect(subscribeMethods(host)).toEqual(['events.subscribe']);
  host.respond('events.subscribe', true);
  host.event('plugin.status', 'second');
  expect(values).toEqual(['second']);
  second.dispose();
  second.dispose();
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.unsubscribe']);
  host.respond('events.unsubscribe', true);
});

test('a second client retries when the first host subscription was rejected', () => {
  const host = iframeFixture();
  const first = createBrokerClient();
  const second = createBrokerClient();
  const values: unknown[] = [];
  first.subscribe('plugin.status', (value) => values.push(value));
  host.respond('events.subscribe', false, false);
  second.subscribe('plugin.status', (value) => values.push(value));
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.subscribe']);
  host.respond('events.subscribe', true);
  host.event('plugin.status', 'ready');
  expect(values).toEqual(['ready', 'ready']);
  first.dispose();
  second.dispose();
  host.respond('events.unsubscribe', true);
});

test('a listener joining in flight requests at most one retry', () => {
  const host = iframeFixture();
  const first = createBrokerClient();
  const second = createBrokerClient();
  first.subscribe('plugin.status', () => undefined);
  second.subscribe('plugin.status', () => undefined);
  expect(subscribeMethods(host)).toEqual(['events.subscribe']);
  host.respond('events.subscribe', false, false);
  host.respond('events.subscribe', false, false);
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.subscribe']);
  first.dispose();
  second.dispose();
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.subscribe']);
});

test('pending subscribe acknowledgments are cleaned up after the last client disposes', () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  broker.subscribe('plugin.status', () => undefined);
  broker.dispose();
  expect(subscribeMethods(host)).toEqual(['events.subscribe']);
  host.respond('events.subscribe', true);
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.unsubscribe']);
  host.respond('events.unsubscribe', true);
});

test('a retired topic is released even when its subscribe acknowledgment is late', () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const normalSetTimeout = globalThis.setTimeout;
  let expire: (() => void) | undefined;
  const timer = spyOn(globalThis, 'setTimeout');
  timer.mockImplementation(((callback: () => void, delay?: number) => {
    if (delay === 31_000 && !expire) {
      expire = callback;
      return normalSetTimeout(() => undefined, delay);
    }
    return normalSetTimeout(callback, delay);
  }) as typeof setTimeout);
  try {
    const release = broker.subscribe('plugin.status', () => undefined);
    release();
    expect(subscribeMethods(host)).toEqual(['events.subscribe']);
    expect(expire).toBeDefined();
    expire?.();
    expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.unsubscribe']);
    host.respond('events.subscribe', true);
    host.respond('events.unsubscribe', true);
    expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.unsubscribe']);
  } finally {
    timer.mockRestore();
    broker.dispose();
  }
});

test('host locale and theme watchers do not publish an older initial snapshot', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const values: string[] = [];
  broker.watchTheme((theme) => values.push(theme));
  broker.watchLocale((locale) => values.push(locale));
  host.respond('events.subscribe', true);
  host.respond('events.subscribe', true);
  host.event('host.theme', 'light');
  host.event('host.locale', 'es');
  host.respond('host.theme', 'dark');
  host.respond('host.locale', 'en');
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  expect(values).toEqual(['light', 'es']);
  broker.dispose();
  host.respond('events.unsubscribe', true);
  host.respond('events.unsubscribe', true);
});

test('a topic swap waits until the host acknowledges freeing the slot', () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  for (let index = 0; index < 31; index += 1) {
    broker.subscribe(`test.slot.${index}`, () => undefined);
    host.respond('events.subscribe', true);
  }
  const release = broker.subscribe('test.previous', () => undefined);
  release();
  const values: unknown[] = [];
  broker.subscribe('test.next', (value) => values.push(value));
  expect(host.requests).toHaveLength(32);

  host.respond('events.subscribe', true);
  expect(host.requests.at(-1)).toMatchObject({
    method: 'events.unsubscribe',
    params: { topics: ['test.previous'] },
  });
  expect(host.requests).toHaveLength(33);
  host.respond('events.unsubscribe', true);
  expect(host.requests.at(-1)).toMatchObject({
    method: 'events.subscribe',
    params: { topics: ['test.next'] },
  });
  host.respond('events.subscribe', true);
  host.event('test.next', 'ready');
  expect(values).toEqual(['ready']);

  broker.dispose();
  for (let index = 0; index < 32; index += 1) host.respond('events.unsubscribe', true);
});

test('a busy host can acknowledge a later bounded unsubscribe retry', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const release = broker.subscribe('test.previous', () => undefined);
  host.respond('events.subscribe', true);
  release();
  host.respond('events.unsubscribe', false, false);
  const values: unknown[] = [];
  broker.subscribe('test.next', (data) => values.push(data));
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.unsubscribe']);

  await Bun.sleep(130);
  expect(subscribeMethods(host)).toEqual([
    'events.subscribe', 'events.unsubscribe', 'events.unsubscribe',
  ]);
  host.respond('events.unsubscribe', true);
  host.respond('events.subscribe', true);
  host.event('test.next', 'ready');
  expect(values).toEqual(['ready']);
  broker.dispose();
  host.respond('events.unsubscribe', true);
});

test('reacquiring a topic cancels an unnecessary scheduled removal', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const release = broker.subscribe('test.topic', () => undefined);
  host.respond('events.subscribe', true);
  release();
  host.respond('events.unsubscribe', false, false);
  const values: unknown[] = [];
  broker.subscribe('test.topic', (data) => values.push(data));

  await Bun.sleep(130);
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.unsubscribe']);
  host.event('test.topic', 'still subscribed');
  expect(values).toEqual(['still subscribed']);
  broker.dispose();
  host.respond('events.unsubscribe', true);
});

test('guide announcements wait for the host event subscription and use the latest copy', () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const started: string[] = [];
  const guide = { id: 'intro', title: 'Intro', description: 'Getting started', steps: 2 };
  broker.announceGuides([guide]);
  expect(host.requests).toHaveLength(0);
  broker.onTourStart((tour) => started.push(tour));
  broker.announceGuides([{ ...guide, title: 'Comenzar' }]);
  expect(subscribeMethods(host)).toEqual(['events.subscribe']);

  host.respond('events.subscribe', true);
  expect(host.requests.at(-1)).toMatchObject({
    method: 'guides.announce',
    params: { guides: [{ ...guide, title: 'Comenzar' }] },
  });
  host.respond('guides.announce', true);
  host.event('host.tour-start', guide.id);
  expect(started).toEqual([guide.id]);
  broker.dispose();
  host.respond('events.unsubscribe', true);
});

test('a guide retries an ordinary transient rejection without losing its metadata', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const release = broker.onTourStart(() => undefined);
  const guides = [{ id: 'intro', title: 'Intro', description: 'Getting started', steps: 2 }];
  broker.announceGuides(guides);
  host.respond('events.subscribe', true);
  host.respond('guides.announce', null, false, 'plugin broker admission full');
  await Bun.sleep(130);
  expect(host.requests.filter(({ method }) => method === 'guides.announce')).toHaveLength(2);
  expect(host.requests.at(-1)).toMatchObject({ method: 'guides.announce', params: { guides } });
  host.respond('guides.announce', true);
  await Promise.resolve();

  broker.announceGuides([]);
  expect(host.requests.at(-1)).toMatchObject({ method: 'guides.announce', params: { guides: [] } });
  release();
  host.respond('events.unsubscribe', true);
  host.respond('guides.announce', true);
  broker.dispose();
});

test('publishing a new guide snapshot replaces stale retry work', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  broker.onTourStart(() => undefined);
  const original = { id: 'intro', title: 'Intro', description: 'Getting started', steps: 2 };
  broker.announceGuides([original]);
  host.respond('events.subscribe', true);
  host.respond('guides.announce', null, false, 'plugin broker admission full');
  await Promise.resolve();
  const latest = { ...original, title: 'Comenzar' };
  broker.announceGuides([latest]);
  expect(host.requests.at(-1)).toMatchObject({ method: 'guides.announce', params: { guides: [latest] } });
  host.respond('guides.announce', true);
  await Bun.sleep(130);
  expect(host.requests.filter(({ method }) => method === 'guides.announce')).toHaveLength(2);
  broker.dispose();
  host.respond('events.unsubscribe', true);
});

test('a disposed client never announces queued guides after a late response', () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  broker.onTourStart(() => undefined);
  broker.announceGuides([{ id: 'intro', title: 'Intro', description: 'Getting started', steps: 2 }]);
  broker.dispose();
  host.respond('events.subscribe', true);
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.unsubscribe']);
  host.respond('events.unsubscribe', true);
});

test('a waiting catalog reuses its tour listener after a transient rejection', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const started: string[] = [];
  const guide = { id: 'guide', title: 'First', description: '', steps: 1 };
  const release = broker.onTourStart((id) => started.push(id));
  broker.announceGuides([guide]);
  host.respond('events.subscribe', false, false, 'plugin broker admission full');
  broker.announceGuides([{ ...guide, title: 'Latest' }]);
  expect(subscribeMethods(host)).toEqual(['events.subscribe']);

  await Bun.sleep(130);
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.subscribe']);
  host.respond('events.subscribe', true);
  expect(host.requests.at(-1)).toMatchObject({
    method: 'guides.announce', params: { guides: [{ ...guide, title: 'Latest' }] },
  });
  host.respond('guides.announce', true);
  host.event('host.tour-start', 'guide');
  expect(started).toEqual(['guide']);

  release();
  host.respond('events.unsubscribe', true);
  broker.dispose();
});

test('an explicit catalog refresh reattempts a previously unready watch', () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const started: string[] = [];
  broker.onTourStart((id) => started.push(id));
  host.respond('events.subscribe', false, false, 'plugin broker admission full');
  broker.announceGuides([{ id: 'guide', title: 'Guide', description: '', steps: 1 }]);
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.subscribe']);
  host.respond('events.subscribe', true);
  host.respond('guides.announce', true);
  host.event('host.tour-start', 'guide');
  expect(started).toEqual(['guide']);
  broker.dispose();
  host.respond('events.unsubscribe', true);
});

test('a removed tour listener cancels its scheduled retry', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const remove = broker.onTourStart(() => undefined);
  broker.announceGuides([{ id: 'guide', title: 'Guide', description: '', steps: 1 }]);
  host.respond('events.subscribe', false, false, 'plugin broker admission full');
  remove();
  await Bun.sleep(130);
  expect(subscribeMethods(host)).toEqual(['events.subscribe']);
  broker.dispose();
});

test('replacement locale watch waits for its subscription before reading', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const first = broker.watchLocale(() => undefined);
  host.respond('events.subscribe', true);
  host.respond('host.locale', 'en');
  first();
  const values: string[] = [];
  broker.watchLocale((locale) => values.push(locale));
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'host.locale', 'events.unsubscribe']);

  host.respond('events.unsubscribe', true);
  expect(host.requests.at(-1)?.method).toBe('events.subscribe');
  host.respond('events.subscribe', true);
  expect(host.requests.at(-1)?.method).toBe('host.locale');
  host.respond('host.locale', 'es');
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  expect(values).toEqual(['es']);
  broker.dispose();
  host.respond('events.unsubscribe', true);
});

test('an older iframe without host watches still reads one locale snapshot', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const values: string[] = [];
  broker.watchLocale((locale) => values.push(locale));
  host.respond('events.subscribe', null, false, 'unsupported topic');
  host.respond('host.locale', 'en');
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  expect(values).toEqual(['en']);
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'host.locale']);
  broker.dispose();
});

test('both broker URLs own one frame catalog across individual client disposal', async () => {
  const host = iframeFixture();
  const first = createBrokerClient();
  const otherBrokerUrl = '../../packages/plugin-ui/src/broker.ts?legacy-catalog-copy';
  const otherGuideUrl = '../../packages/plugin-ui/src/guides.ts?legacy-catalog-copy';
  const { createBrokerClient: createOther } = await import(otherBrokerUrl) as typeof import('../../packages/plugin-ui/src/broker.ts');
  const { registerPluginGuide: registerOther } = await import(otherGuideUrl) as typeof import('../../packages/plugin-ui/src/guides.ts');
  const second = createOther();
  const started: string[] = [];
  const base = {
    title: 'Guide', description: '', labels: { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' },
    steps: () => [],
  };
  const a = registerPluginGuide(first, { ...base, id: 'first', beforeStart: () => started.push('first') });
  const b = registerOther(second, { ...base, id: 'second', beforeStart: () => started.push('second') });
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.subscribe']);
  host.respond('events.subscribe', true);
  expect(host.requests.at(-1)).toMatchObject({
    method: 'guides.announce', params: { guides: [{ id: 'first' }, { id: 'second' }] },
  });
  host.respond('guides.announce', true);
  await Promise.resolve();
  first.dispose();
  a.start();
  expect(started).toEqual([]);
  expect(host.requests.at(-1)).toMatchObject({
    method: 'guides.announce', params: { guides: [{ id: 'second' }] },
  });
  host.respond('guides.announce', true);
  await Promise.resolve();
  host.event('host.tour-start', 'second');
  expect(started).toEqual(['second']);

  b.dispose();
  const updates = host.requests.filter(({ method }) => method === 'guides.announce');
  expect(updates.at(-1)).toMatchObject({ params: { guides: [] } });
  second.dispose();
  host.respond('events.subscribe', true);
  host.respond('guides.announce', true);
  host.respond('events.unsubscribe', true);
  host.respond('events.unsubscribe', true);
});

/** Runs only the client deadlines chosen by a test; real wall time is irrelevant. */
function captureDeadlines(delays: number[]) {
  const callbacks = new Map<number, Array<{ timer: ReturnType<typeof setTimeout>; expire: () => void }>>();
  const original = globalThis.setTimeout;
  const timeout = spyOn(globalThis, 'setTimeout');
  timeout.mockImplementation(((callback: () => void, delay?: number) => {
    if (delay === undefined || !delays.includes(delay)) return original(callback, delay);
    const timer = original(() => undefined, delay);
    const captured = callbacks.get(delay) ?? [];
    captured.push({ timer, expire: callback });
    callbacks.set(delay, captured);
    return timer;
  }) as typeof setTimeout);
  return {
    expire(delay: number) {
      const head = callbacks.get(delay)?.shift();
      if (!head) throw new Error(`No captured deadline for ${delay}`);
      clearTimeout(head.timer);
      head.expire();
    },
    restore() {
      for (const captured of callbacks.values()) {
        for (const { timer } of captured) clearTimeout(timer);
      }
      timeout.mockRestore();
    },
  };
}

test('replacement watcher reestablishes the same topic after an unanswered removal', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const remove = broker.watchLocale(() => undefined);
  host.respond('events.subscribe', true);
  host.respond('host.locale', 'en');
  const time = captureDeadlines([31_000]);
  try {
    remove();
    const values: string[] = [];
    broker.watchLocale((locale) => values.push(locale));
    time.expire(31_000);
    expect(host.requests.at(-1)).toMatchObject({ method: 'events.subscribe', params: { topics: ['host.locale'] } });
    expect(values).toEqual([]);
    host.respond('events.subscribe', true);
    host.respond('host.locale', 'es');
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    host.event('host.locale', 'fr');
    expect(values).toEqual(['es', 'fr']);
    host.respond('events.unsubscribe', true);
    broker.dispose();
    host.respond('events.unsubscribe', true);
  } finally {
    time.restore();
    broker.dispose();
  }
});

test('an initial locale snapshot retries after a transient busy reply', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const values: string[] = [];
  broker.watchLocale((locale) => values.push(locale));
  host.respond('events.subscribe', true);
  host.respond('host.locale', null, false, 'plugin broker admission full');
  await Bun.sleep(130);
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'host.locale', 'host.locale']);
  host.respond('host.locale', 'es');
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  expect(values).toEqual(['es']);
  broker.dispose();
  host.respond('events.unsubscribe', true);
});

test('a fresh host update cancels the initial value retry', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const values: string[] = [];
  broker.watchTheme((theme) => values.push(theme));
  host.respond('events.subscribe', true);
  host.respond('host.theme', null, false, 'plugin broker admission full');
  await new Promise<void>((resolve) => queueMicrotask(resolve));
  host.event('host.theme', 'light');
  await Bun.sleep(130);
  expect(values).toEqual(['light']);
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'host.theme']);
  broker.dispose();
  host.respond('events.unsubscribe', true);
});

test('ordinary iframe RPCs time out without cancelling a longer picker or later request', async () => {
  const host = iframeFixture();
  const time = captureDeadlines([31_000, 5 * 60_000]);
  const broker = createBrokerClient();
  try {
    const lost = broker.getSettings();
    const picker = broker.pickMedia();
    time.expire(31_000);
    await expect(lost).rejects.toThrow('no iframe broker reply for settings.get');
    host.respond('settings.get', { stale: true });
    const fresh = broker.getSettings();
    host.respond('settings.get', { voice: 'F2' });
    host.respond('media.pick', { selection: null });
    expect(await fresh).toEqual({ voice: 'F2' });
    expect(await picker).toBeNull();
  } finally {
    broker.dispose();
    time.restore();
  }
});

test('an unanswered announcement does not block the latest withdrawal', async () => {
  const host = iframeFixture();
  const time = captureDeadlines([5_000]);
  const broker = createBrokerClient();
  try {
    const remove = broker.onTourStart(() => undefined);
    broker.announceGuides([{ id: 'demo', title: 'Demo', description: '', steps: 1 }]);
    host.respond('events.subscribe', true);
    broker.announceGuides([]);
    remove();
    host.respond('events.unsubscribe', true);
    time.expire(5_000);
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    expect(host.requests.filter(({ method }) => method === 'guides.announce')).toHaveLength(2);
    expect(host.requests.at(-1)).toMatchObject({ method: 'guides.announce', params: { guides: [] } });
    host.respond('guides.announce', true); // late original acknowledgment
    host.respond('guides.announce', true); // withdrawal acknowledgment
  } finally {
    broker.dispose();
    time.restore();
  }
});

test('retiring a locale watcher cannot cancel the retry owed to a retained listener', () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const stopWatch = broker.watchLocale(() => undefined);
  const received: unknown[] = [];
  const stopListener = broker.subscribe('host.locale', (value) => received.push(value));
  host.respond('events.subscribe', null, false, 'plugin broker admission full');
  expect(subscribeMethods(host)).toEqual(['events.subscribe']);
  stopWatch();
  expect(subscribeMethods(host)).toEqual(['events.subscribe', 'events.subscribe']);
  host.respond('events.subscribe', true);
  host.event('host.locale', 'es');
  expect(received).toEqual(['es']);
  stopListener();
  host.respond('events.unsubscribe', true);
  broker.dispose();
});

test('retiring a broker during settings serialization sends no settings request', async () => {
  const host = iframeFixture();
  const broker = createBrokerClient();
  const call = broker.setSettings({
    toJSON() {
      broker.dispose();
      return { theme: 'dark' };
    },
  });
  const result = call.then(() => 'unexpected success', (error: Error) => error.message);
  if (host.requests.length) host.respond('settings.set', {}, true);
  await expect(Promise.race([result, Bun.sleep(5).then(() => 'still pending')])).resolves.toBe('broker disposed');
  expect(host.requests).toEqual([]);
});

test('overlays require the complete native surface and never use the iframe transport', () => {
  const postMessage = mock(() => undefined);
  for (const tiktools of [undefined, nativeTikTools(), { ...nativeTikTools(), overlaysV1: { status() {} } }]) {
    installWindow({ parent: { postMessage }, tiktools, addEventListener() {}, removeEventListener() {} });
    const broker = createBrokerClient();
    expect(broker.overlaysV1).toBeUndefined();
    broker.dispose();
  }
  expect(postMessage).not.toHaveBeenCalled();
});

test('overlays expose only local native operations and reject calls after disposal', async () => {
  const source = { title: 'Chat', behavior: { type: 'chat-list', limit: 10 }, template: '<div />' };
  const doc = { id: 'one', ...source, css: '', updatedAt: 1 };
  const summary = { id: doc.id, title: doc.title, behaviorType: 'chat-list', hasScript: false, updatedAt: 1 };
  const saved = { id: doc.id, css: '', updatedAt: 1, diagnostics: [] };
  const native = {
    status: async () => ({ state: 'ready', port: 17452, error: null, extra: true }),
    documentsList: async () => [summary],
    documentsGet: mock(async () => doc),
    documentsCreate: mock(async () => doc),
    documentsSave: mock(async () => saved),
    documentsDelete: mock(async () => ({ ok: true })),
    copyDocumentUrl: mock(async () => ({ ok: true, url: 'unused' })),
    previewDocument() {},
    backupDocument() {},
  };
  installWindow({
    parent: {}, tiktools: { ...nativeTikTools(), overlaysV1: native },
    addEventListener() {}, removeEventListener() {},
  });
  const broker = createBrokerClient();
  const api = broker.overlaysV1!;
  expect(Object.isFrozen(api)).toBe(true);
  expect('previewDocument' in api).toBe(false);
  expect('backupDocument' in api).toBe(false);
  expect(await api.status()).toEqual({ state: 'ready', port: 17452, error: null });
  expect(await api.documentsList()).toEqual([summary]);
  expect(await api.documentsGet(doc)).toEqual(doc);
  expect(native.documentsGet).toHaveBeenCalledWith({ id: doc.id });
  expect(await api.documentsCreate({ kind: 'chat' })).toEqual(doc);
  expect(native.documentsCreate).toHaveBeenCalledWith({ kind: 'chat' });
  expect(await api.documentsSave(source)).toEqual(saved);
  expect(await api.documentsSave(doc)).toEqual(saved);
  expect(native.documentsSave.mock.calls).toEqual([[source], [{ id: doc.id, ...source }]]);
  expect(await api.copyDocumentUrl(doc)).toEqual({ ok: true });
  expect(native.copyDocumentUrl).toHaveBeenCalledWith({ id: doc.id });
  native.documentsDelete.mockRejectedValueOnce(new Error('host unavailable'));
  await expect(api.documentsDelete(doc)).rejects.toThrow('host unavailable');
  expect(native.documentsDelete).toHaveBeenCalledWith({ id: doc.id });
  broker.dispose();
  await expect(api.documentsDelete(doc)).rejects.toThrow('broker disposed');
  expect(native.documentsDelete).toHaveBeenCalledTimes(1);
});
