import { afterEach, expect, test } from 'bun:test';
import { createApp, h, nextTick, ref } from 'vue';

import { createElement, Fragment, jsx } from '../../packages/plugin-ui/src/jsx-runtime.ts';
import { renderPluginUi } from '../../packages/plugin-ui/src/kit.ts';
import TrimSlider from '../../packages/plugin-ui/src/vue/TrimSlider.vue';

function fixture(): HTMLDivElement {
  const root = document.createElement('div');
  document.body.append(root);
  return root;
}

afterEach(() => {
  document.body.replaceChildren();
});

function query<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`No fixture element: ${selector}`);
  return element;
}

test('JSX reuses frozen props and mounts single children through either Fragment factory', () => {
  const root = fixture();
  const props = Object.freeze({ children: 'Ready', key: 'caller' });
  const app = createApp({
    render: () => h('main', [
      jsx(Fragment, props, 'explicit'),
      jsx(Fragment, props),
      createElement(Fragment, null, 'Go'),
      createElement(Fragment, { children: 'Now' }),
    ]),
  });
  try {
    app.mount(root);
    expect(root.textContent).toBe('ReadyReadyGoNow');
    expect(props).toEqual({ children: 'Ready', key: 'caller' });
  } finally {
    app.unmount();
  }
});

test('binding peers reflect the edited value and settings can replace themselves', async () => {
  const root = fixture();
  const saved: unknown[] = [];
  const view = renderPluginUi(root, { nodes: [
    { type: 'input', key: 'first', bind: 'settings.text' },
    { type: 'input', key: 'second', bind: 'settings.text' },
    { type: 'button', key: 'save', action: { type: 'save-settings' } },
  ] }, { settings: { text: 'before' }, saveSettings: (values) => { saved.push(values); } });
  try {
    const first = query<HTMLInputElement>(root, '#first');
    const second = query<HTMLInputElement>(root, '#second');
    first.value = 'after';
    first.setSelectionRange(2, 2);
    first.dispatchEvent(new Event('input'));
    expect(first.selectionStart).toBe(2);
    expect(second.value).toBe('after');
    view.updateSettings(view.state);
    query<HTMLButtonElement>(root, '#save').click();
    expect(saved).toEqual([{ text: 'after' }]);
    await Promise.resolve();
  } finally {
    view.destroy();
  }
});

test('removed select settings reset to the first enabled choice', () => {
  const root = fixture();
  const view = renderPluginUi(root, { nodes: [
    { type: 'select', key: 'choice', bind: 'settings.choice', options: [
      { value: 'disabled', label: 'Disabled', disabled: true },
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ] },
  ] }, { settings: { choice: 'b' } });
  try {
    const select = query<HTMLSelectElement>(root, '#choice');
    expect(select.value).toBe('b');
    view.updateSettings({});
    expect(select.value).toBe('a');
  } finally {
    view.destroy();
  }
});

test('generated accessible IDs do not collide with public or compound keys', async () => {
  const root = fixture();
  const view = renderPluginUi(root, { nodes: [
    { type: 'tabs', key: 'main', tabs: [{ id: 'account-extra', label: 'One', children: [] }] },
    { type: 'tabs', key: 'main-account', tabs: [{ id: 'extra', label: 'Two', children: [] }] },
    { type: 'input', key: 'main-account-extra', bind: 'settings.name' },
    { type: 'modal', key: 'help', title: 'Help', children: [] },
    { type: 'heading', key: 'help-title', text: 'Another title' },
  ] }, { settings: {} });
  try {
    await Promise.resolve();
    const elements = [...root.querySelectorAll('[id]')];
    expect(new Set(elements.map((element) => element.id)).size).toBe(elements.length);
    for (const button of root.querySelectorAll('[role=tab]')) {
      const panel = elements.find((element) => element.id === button.getAttribute('aria-controls'));
      expect(panel?.getAttribute('aria-labelledby')).toBe(button.id);
    }
    const modal = query(root, '#help');
    expect(elements.find((element) => element.id === modal.getAttribute('aria-labelledby'))?.textContent).toBe('Help');
  } finally {
    view.destroy();
  }
});

function mountTrim(initialStart: number, initialDuration: number, max: number) {
  const root = fixture();
  const start = ref(initialStart);
  const duration = ref(initialDuration);
  const values: Array<[string, number]> = [];
  const app = createApp({
    render: () => h(TrimSlider, {
      start: start.value,
      duration: duration.value,
      max,
      'onUpdate:start': (value: number) => {
        values.push(['start', value]);
        start.value = value;
      },
      'onUpdate:duration': (value: number) => {
        values.push(['duration', value]);
        duration.value = value;
      },
    }),
  });
  app.mount(root);
  return {
    app,
    start,
    duration,
    values,
    track: query<HTMLElement>(root, '.tk-trim__track'),
    startThumb: query<HTMLElement>(root, '.tk-trim__thumb--start'),
    endThumb: query<HTMLElement>(root, '.tk-trim__thumb--end'),
  };
}

const press = (element: HTMLElement, key: string) => element.dispatchEvent(new KeyboardEvent('keydown', { key }));
function pointer(target: EventTarget, type: string, pointerId: number, clientX: number, clientY = 0) {
  target.dispatchEvent(new PointerEvent(type, { pointerId, clientX, clientY, button: 0, bubbles: true }));
}

test('keyboard moves only the requested thumb within the exact track end and reactive ARIA bounds', async () => {
  const trim = mountTrim(1.04, 4, 10.06);
  try {
    expect(trim.startThumb.getAttribute('aria-valuemax')).toBe('3.04');
    expect(trim.endThumb.getAttribute('aria-valuemin')).toBe('3.04');
    press(trim.endThumb, 'End');
    await nextTick();
    expect(trim.start.value).toBe(1.04);
    expect(trim.start.value + trim.duration.value).toBeCloseTo(10.06, 12);
    expect(trim.start.value + trim.duration.value).toBeLessThanOrEqual(10.06);
    expect(trim.endThumb.getAttribute('aria-valuemax')).toBe('10.06');
    expect(Number(trim.startThumb.getAttribute('aria-valuemax'))).toBeCloseTo(8.06, 12);
    press(trim.startThumb, 'Home');
    await nextTick();
    expect(trim.start.value).toBe(0);
    expect(trim.duration.value).toBeCloseTo(10.06, 12);
  } finally {
    trim.app.unmount();
  }
});

test('thumb drag preserves grab offset and pointer ownership and stops on unmount', async () => {
  const trim = mountTrim(5, 5, 30);
  trim.track.getBoundingClientRect = () => ({ left: 0, width: 180 }) as DOMRect;
  trim.startThumb.getBoundingClientRect = () => ({ left: 22, width: 16 }) as DOMRect;
  pointer(trim.startThumb, 'pointerdown', 1, 36);
  pointer(window, 'pointermove', 1, 36, 4);
  pointer(trim.endThumb, 'pointerdown', 2, 65);
  pointer(window, 'pointermove', 2, 66);
  pointer(window, 'pointerup', 2, 66);
  expect(trim.values).toEqual([]);
  pointer(window, 'pointermove', 1, 42);
  await nextTick();
  expect(trim.start.value).toBe(6);
  expect(trim.start.value + trim.duration.value).toBe(10);
  const before = trim.values.length;
  trim.app.unmount();
  pointer(window, 'pointermove', 1, 48);
  expect(trim.values.length).toBe(before);
});


test('bindings reject empty path segments before rendering but preserve valid nested settings', () => {
  const root = fixture();
  for (const bind of ['settings.', 'settings.name.', 'settings..name', 'name']) {
    expect(() => renderPluginUi(root, { nodes: [
      { type: 'input', key: 'name', bind },
    ] }, { settings: {} })).toThrow('invalid plugin UI binding');
    expect(root.childElementCount).toBe(0);
  }
  const view = renderPluginUi(root, { nodes: [
    { type: 'input', key: 'name', bind: 'settings.profile.name' },
  ] }, { settings: { profile: { name: 'Alice' } } });
  const input = query<HTMLInputElement>(root, '#name');
  expect(input.value).toBe('Alice');
  input.value = 'Bob';
  input.dispatchEvent(new Event('input'));
  expect(view.state).toEqual({ profile: { name: 'Bob' } });
  view.destroy();
});

test('a rejected action announces its error and a successful retry clears it', async () => {
  const root = fixture();
  let attempts = 0;
  const view = renderPluginUi(root, { nodes: [
    { type: 'button', key: 'save', action: { type: 'save-settings' } },
  ] }, { settings: {}, saveSettings: async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('Save temporarily unavailable');
  } });
  const save = query<HTMLButtonElement>(root, '#save');
  save.click();
  expect(save.disabled).toBe(true);
  await Promise.resolve();
  const error = query(root, '[role=alert]');
  expect(save.disabled).toBe(false);
  expect(error.textContent).toBe('Save temporarily unavailable');
  expect(save.getAttribute('aria-describedby')).toBe(error.id);
  save.click();
  await Promise.resolve();
  expect(save.disabled).toBe(false);
  expect(root.querySelector('[role=alert]')).toBeNull();
  expect(save.hasAttribute('aria-describedby')).toBe(false);
  view.destroy();
});
