import { afterEach, expect, spyOn, test } from 'bun:test';
import { registerPluginGuide, type PluginGuideHandle } from '../../packages/plugin-ui/src/guides.ts';

afterEach(() => document.body.replaceChildren());

test('stopping preserves a replacement started by onFinish while disposal prevents restarts', () => {
  const button = document.createElement('button');
  button.id = 'target';
  document.body.append(button);
  let unsubscribed = 0;
  let beforeStart = 0;
  let handle: PluginGuideHandle | undefined;
  let finishCount = 0;
  handle = registerPluginGuide({
    announceGuides() {},
    onTourStart: () => () => { unsubscribed += 1; },
    watchLocale: () => () => { unsubscribed += 1; },
  }, {
    id: 'demo',
    title: 'Demo',
    description: 'Guide lifecycle',
    labels: { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' },
    steps: () => [{ selector: '#target', title: 'Target', body: 'Start here' }],
    beforeStart: () => { beforeStart += 1; },
    options: {
      // The engine still creates real overlays and invokes onFinish on
      // stop; do not wait for motion/layout in this ownership test.
      autoStart: false,
      onFinish: () => {
        finishCount += 1;
        handle?.start();
      },
    },
  });
  handle.start();
  expect(handle.active()).toBe(true);
  expect(document.body.querySelectorAll('[role=dialog]')).toHaveLength(1);
  handle.stop();
  expect(beforeStart).toBe(2);
  expect(finishCount).toBe(1);
  expect(handle.active()).toBe(true);
  expect(document.body.querySelectorAll('[role=dialog]')).toHaveLength(1);
  handle.dispose();
  handle.dispose();
  expect(unsubscribed).toBe(2);
  expect(beforeStart).toBe(2);
  expect(finishCount).toBe(2);
  expect(handle.active()).toBe(false);
  expect(document.body.querySelectorAll('[role=dialog]')).toHaveLength(0);
});

const labels = { next: 'Next', back: 'Back', done: 'Done', skip: 'Skip' };

test('the host receives the complete guide catalog and only one shared subscription', () => {
  const announced: Array<{ id: string; title: string }[]> = [];
  const started: string[] = [];
  const hostListeners: { tour?: (id: string) => void; locale?: (locale: string) => void } = {};
  let unsubscribed = 0;
  const broker = {
    announceGuides(guides: Array<{ id: string; title: string }>) {
      announced.push(guides.map(({ id, title }) => ({ id, title })));
    },
    onTourStart(listener: (id: string) => void) {
      expect(hostListeners.tour).toBeUndefined();
      hostListeners.tour = listener;
      return () => { delete hostListeners.tour; unsubscribed += 1; };
    },
    watchLocale(listener: (locale: string) => void) {
      expect(hostListeners.locale).toBeUndefined();
      hostListeners.locale = listener;
      return () => { delete hostListeners.locale; unsubscribed += 1; };
    },
  };
  const first = { id: 'first', title: 'First', description: 'First guide', labels, steps: () => [] };
  const a = registerPluginGuide(broker, first);
  const b = registerPluginGuide(broker, {
    ...first, id: 'second', title: 'Second', beforeStart: () => started.push('second'),
  });
  expect(announced.at(-1)).toEqual([{ id: 'first', title: 'First' }, { id: 'second', title: 'Second' }]);
  first.title = 'Primero';
  hostListeners.locale?.('es');
  expect(announced.at(-1)?.[0]?.title).toBe('Primero');
  a.dispose();
  expect(announced.at(-1)).toEqual([{ id: 'second', title: 'Second' }]);
  expect(unsubscribed).toBe(0);
  hostListeners.tour?.('first');
  hostListeners.tour?.('second');
  expect(started).toEqual(['second']);
  b.dispose();
  expect(announced.at(-1)).toEqual([]);
  expect(unsubscribed).toBe(2);
});

test('a throwing cleanup does not leave a guide active or skip other callbacks', () => {
  const target = document.createElement('button');
  target.id = 'target';
  document.body.append(target);
  let stopped = 0;
  let unsubscribed = 0;
  const handle = registerPluginGuide({
    announceGuides() {},
    onTourStart: () => () => { throw new Error('host cleanup failed'); },
    watchLocale: () => () => { unsubscribed += 1; },
  }, {
    id: 'demo',
    title: 'Demo',
    description: 'Guide lifecycle',
    labels,
    steps: () => [{ selector: '#target', title: 'Target', body: 'Start here' }],
    options: { autoStart: false, onFinish: () => { stopped += 1; } },
  });
  handle.start();
  expect(handle.active()).toBe(true);
  expect(() => handle.dispose()).toThrow('host cleanup failed');
  handle.dispose();
  expect(unsubscribed).toBe(1);
  expect(stopped).toBe(1);
  expect(handle.active()).toBe(false);
  expect(document.querySelector('[role=dialog]')).toBeNull();
});

test('a seventeenth guide leaves the accepted catalog intact and does not consume a slot', () => {
  const announcements: string[][] = [];
  const broker = {
    announceGuides(guides: Array<{ id: string }>) { announcements.push(guides.map((guide) => guide.id)); },
    onTourStart: () => () => undefined,
    watchLocale: () => () => undefined,
  };
  const create = (id: string) => registerPluginGuide(broker, {
    id, title: id, description: '', labels, steps: () => [],
  });
  const handles = Array.from({ length: 16 }, (_, index) => create(`guide-${index}`));
  try {
    expect(announcements.at(-1)).toHaveLength(16);
    const before = announcements.length;
    expect(() => create('over-limit')).toThrow('at most 16');
    expect(announcements).toHaveLength(before);
    handles[0]?.dispose();
    const replacement = create('replacement');
    expect(announcements.at(-1)).toHaveLength(16);
    expect(announcements.at(-1)).not.toContain('guide-0');
    replacement.dispose();
  } finally {
    for (const handle of handles) handle.dispose();
  }
  expect(announcements.at(-1)).toEqual([]);
});

function catalogFixture() {
  const announcements: Array<Array<{ id: string; title: string }>> = [];
  const callbacks: { tour?: (id: string) => void; locale?: (locale: string) => void } = {};
  const broker = {
    announceGuides(guides: Array<{ id: string; title: string }>) {
      announcements.push(guides.map(({ id, title }) => ({ id, title })));
    },
    onTourStart(tour: (id: string) => void) {
      callbacks.tour = tour;
      return () => { delete callbacks.tour; };
    },
    watchLocale(locale: (locale: string) => void) {
      callbacks.locale = locale;
      return () => { delete callbacks.locale; };
    },
  };
  return { announcements, callbacks, broker };
}

test('a metadata callback may remove another guide without restoring it in the catalog', () => {
  const { announcements, broker } = catalogFixture();
  let other: PluginGuideHandle | undefined;
  let retire = false;
  const a = registerPluginGuide(broker, {
    id: 'guide-a', title: 'A', description: '', labels,
    steps: () => {
      if (retire) other?.dispose();
      return [];
    },
  });
  other = registerPluginGuide(broker, { id: 'guide-b', title: 'B', description: '', labels, steps: () => [] });
  expect(announcements.at(-1)).toEqual([{ id: 'guide-a', title: 'A' }, { id: 'guide-b', title: 'B' }]);
  retire = true;
  a.announce();
  expect(announcements.at(-1)).toEqual([{ id: 'guide-a', title: 'A' }]);
  a.dispose();
});

test('catalog, tour dispatch and cleanup keep the original registration id', () => {
  const { announcements, callbacks, broker } = catalogFixture();
  const started: string[] = [];
  const guide = {
    id: 'intro', title: 'Intro', description: '', labels, steps: () => [],
    beforeStart: () => started.push('intro'),
  };
  const handle = registerPluginGuide(broker, guide);
  guide.id = 'basics';
  guide.title = 'Basics';
  handle.announce();
  expect(announcements.at(-1)).toEqual([{ id: 'intro', title: 'Basics' }]);
  callbacks.tour?.('basics');
  callbacks.tour?.('intro');
  expect(started).toEqual(['intro']);
  handle.dispose();
  expect(announcements.at(-1)).toEqual([]);
});

test('invalid initial metadata does not reserve a guide or block valid siblings', () => {
  const { announcements, broker } = catalogFixture();
  const guide = { id: 'intro', title: ' ', description: '', labels, steps: () => [] };
  expect(() => registerPluginGuide(broker, guide)).toThrow('invalid catalog metadata');
  expect(() => registerPluginGuide(broker, { ...guide, id: 'NOT-STABLE', title: 'Intro' })).toThrow('invalid plugin guide id');
  expect(announcements).toEqual([]);
  const valid = registerPluginGuide(broker, { ...guide, title: 'Intro' });
  expect(announcements.at(-1)).toEqual([{ id: 'intro', title: 'Intro' }]);
  valid.dispose();
});

test('removing a guide still withdraws it when a surviving metadata callback fails', () => {
  const { announcements, broker } = catalogFixture();
  const warning = spyOn(console, 'warn').mockImplementation(() => undefined);
  let fault = false;
  const a = registerPluginGuide(broker, {
    id: 'guide-a', title: 'A', description: '', labels,
    steps: () => {
      if (fault) throw new Error('steps are temporarily unavailable');
      return [];
    },
  });
  const b = registerPluginGuide(broker, { id: 'guide-b', title: 'B', description: '', labels, steps: () => [] });
  try {
    fault = true;
    b.dispose();
    expect(announcements.at(-1)).toEqual([{ id: 'guide-a', title: 'A' }]);
    expect(warning).toHaveBeenCalledTimes(1);
    a.dispose();
    expect(announcements.at(-1)).toEqual([]);
  } finally {
    warning.mockRestore();
    a.dispose();
    b.dispose();
  }
});

test('locale refresh retries once after a guide removal and publishes the survivor in the new language', async () => {
  const { announcements, callbacks, broker } = catalogFixture();
  let other: PluginGuideHandle | undefined;
  let retire = false;
  let calls = 0;
  const survivor = {
    id: 'guide-a', title: 'English', description: '', labels,
    steps: () => {
      calls += 1;
      if (retire) other?.dispose();
      return [];
    },
  };
  const a = registerPluginGuide(broker, survivor);
  other = registerPluginGuide(broker, { id: 'guide-b', title: 'Other', description: '', labels, steps: () => [] });
  const prior = calls;
  survivor.title = 'Español';
  retire = true;
  callbacks.locale?.('es');
  expect(announcements.at(-1)).toEqual([{ id: 'guide-a', title: 'English' }]);
  await Promise.resolve();
  expect(announcements.at(-1)).toEqual([{ id: 'guide-a', title: 'Español' }]);
  expect(calls - prior).toBe(2);
  a.dispose();
});
