import { afterEach, expect, test } from 'bun:test';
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
