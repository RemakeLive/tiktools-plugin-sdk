import { afterEach, expect, test } from 'bun:test';
import { createApp, h, nextTick, ref } from 'vue';
import { readFileSync } from 'node:fs';

import { createElement, Fragment, jsx } from '../../packages/plugin-ui/src/jsx-runtime.ts';
import { icon } from '../../packages/plugin-ui/src/icons.ts';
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

test('a reset selection can explicitly save the first enabled option', async () => {
  const root = fixture();
  const saved: unknown[] = [];
  const view = renderPluginUi(root, { nodes: [
    { type: 'select', key: 'choice', bind: 'settings.choice', options: [
      { value: 'disabled', label: 'Disabled', disabled: true },
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
    ] },
    { type: 'button', key: 'save', action: { type: 'save-settings' } },
  ] }, { settings: { choice: 'b' }, saveSettings: (values) => { saved.push(values); } });
  try {
    const select = query<HTMLSelectElement>(root, '#choice');
    expect(select.value).toBe('b');
    view.updateSettings({});
    expect(select.selectedIndex).toBe(0);
    expect(select.options[0]?.disabled).toBe(true);
    const save = query<HTMLButtonElement>(root, '#save');
    save.click();
    expect(saved).toEqual([{}]);
    await Promise.resolve();
    select.value = 'a';
    select.dispatchEvent(new Event('change'));
    save.click();
    expect(saved).toEqual([{}, { choice: 'a' }]);
  } finally {
    view.destroy();
  }
});

test('declarative controls save edits without materializing an unset selection', async () => {
  const root = fixture();
  const saved: unknown[] = [];
  const view = renderPluginUi(root, { nodes: [
    { type: 'input', key: 'server-url', bind: 'settings.serverUrl', label: 'Server URL' },
    { type: 'checkbox', key: 'enabled', bind: 'settings.enabled', label: 'Enable automation' },
    { type: 'select', key: 'voice', bind: 'settings.voice', label: 'Voice quality', options: [
      { value: 'standard', label: 'Standard' },
      { value: 'quality', label: 'Quality' },
    ] },
    { type: 'button', key: 'save', title: 'Save', action: { type: 'save-settings' } },
  ] }, { settings: { serverUrl: 'http://127.0.0.1:8080', enabled: false }, saveSettings: (values) => { saved.push(values); } });
  try {
    const server = query<HTMLInputElement>(root, '#server-url');
    const enabled = query<HTMLInputElement>(root, '#enabled');
    const voice = query<HTMLSelectElement>(root, '#voice');
    const save = query<HTMLButtonElement>(root, '#save');
    expect(server.value).toBe('http://127.0.0.1:8080');
    expect(enabled.checked).toBe(false);
    expect(voice.value).toBe('');
    expect(voice.selectedOptions[0]?.disabled).toBe(true);

    server.value = 'http://localhost:9000';
    server.dispatchEvent(new Event('input', { bubbles: true }));
    enabled.checked = true;
    enabled.dispatchEvent(new Event('change', { bubbles: true }));
    save.click();
    expect(saved).toEqual([{ serverUrl: 'http://localhost:9000', enabled: true }]);
    await Promise.resolve();

    voice.value = 'standard';
    voice.dispatchEvent(new Event('change', { bubbles: true }));
    save.click();
    expect(saved[1]).toEqual({ serverUrl: 'http://localhost:9000', enabled: true, voice: 'standard' });
    await Promise.resolve();
    expect(save.disabled).toBe(false);
  } finally {
    view.destroy();
  }
});

test('hash-routed tabs follow initial, returned and cleared routes and modal actions use stable keys', async () => {
  const root = fixture();
  const hash = window.location.hash;
  window.location.hash = '#advanced';
  const view = renderPluginUi(root, { nodes: [
    { type: 'tabs', key: 'settings-tabs', hash: true, tabs: [
      { id: 'general', label: 'General', children: [] },
      { id: 'advanced', label: 'Advanced', children: [
        { type: 'button', key: 'open-settings', title: 'Open settings', action: { type: 'open-modal', target: 'settings-modal' } },
      ] },
    ] },
    { type: 'modal', key: 'settings-modal', title: 'Modal settings', children: [
      { type: 'button', key: 'close-settings', title: 'Close settings', action: { type: 'close-modal', target: 'settings-modal' } },
    ] },
  ] }, { settings: {} });
  try {
    const general = query<HTMLButtonElement>(root, '[role=tab]:first-child');
    const advanced = query<HTMLButtonElement>(root, '[role=tab]:last-child');
    const dialog = query<HTMLDialogElement>(root, '#settings-modal');
    const assertActive = (active: HTMLButtonElement, inactive: HTMLButtonElement): void => {
      expect(active.getAttribute('aria-selected')).toBe('true');
      expect(inactive.getAttribute('aria-selected')).toBe('false');
      const panel = (button: HTMLButtonElement) => query<HTMLElement>(root, '#' + button.getAttribute('aria-controls'));
      expect(panel(active).hidden).toBe(false);
      expect(panel(inactive).hidden).toBe(true);
    };
    const applyLocation = (next: string): void => {
      window.location.hash = next;
      window.dispatchEvent(new window.HashChangeEvent('hashchange'));
    };

    await Promise.resolve();
    assertActive(advanced, general);
    general.click();
    expect(window.location.hash).toBe('#general');
    assertActive(general, advanced);

    // Simulate the hashchange delivered by browser Back without relying on
    // happy-dom history traversal or timer ordering.
    applyLocation('#advanced');
    assertActive(advanced, general);
    query<HTMLButtonElement>(root, '#open-settings').click();
    expect(dialog.open).toBe(true);
    query<HTMLButtonElement>(root, '#close-settings').click();
    expect(dialog.open).toBe(false);

    view.openModal('settings-modal');
    expect(dialog.open).toBe(true);
    view.closeModal('settings-modal');
    expect(dialog.open).toBe(false);
    applyLocation('');
    assertActive(general, advanced);
    view.showTab('settings-tabs', 'advanced');
    expect(window.location.hash).toBe('#advanced');
    assertActive(advanced, general);
  } finally {
    view.destroy();
    window.location.hash = hash;
  }
});

test('kit mounts share one generated stylesheet and use semantic plugin classes', () => {
  const first = fixture();
  const second = fixture();
  const definition = (key: string) => ({ nodes: [{ type: 'input' as const, key, bind: 'settings.name' }] });
  const firstView = renderPluginUi(first, definition('first-name'), { settings: {} });
  const secondView = renderPluginUi(second, definition('second-name'), { settings: {} });
  try {
    const styles = document.head.querySelectorAll('style#tiktools-plugin-ui-utilitycss');
    expect(styles).toHaveLength(1);
    expect(styles[0]?.textContent).toContain('.ui-plugin-root');
    expect(styles[0]?.textContent).toContain('.ui-plugin-input');
    for (const root of [first, second]) {
      const container = query<HTMLElement>(root, '.ui-plugin-root');
      expect([...container.classList].some((name) => name.startsWith('tk-'))).toBe(false);
      expect(query<HTMLInputElement>(container, 'input').classList.contains('ui-plugin-input')).toBe(true);
    }
  } finally {
    firstView.destroy();
    secondView.destroy();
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
  const trackLength = ref(max);
  const values: Array<[string, number]> = [];
  const app = createApp({
    render: () => h(TrimSlider, {
      start: start.value,
      duration: duration.value,
      max: trackLength.value,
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
    root,
    start,
    duration,
    trackLength,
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

function trimLabels(root: HTMLElement): Array<string | null> {
  return Array.from(root.querySelectorAll('.tk-trim__labels span'), label => label.textContent);
}

test('dragging the start shortens the duration at the end of a 30s source', async () => {
  const trim = mountTrim(0, 30, 30);
  try {
    trim.track.getBoundingClientRect = () => new window.DOMRect(0, 0, 100, 24);
    pointer(trim.track, 'pointerdown', 1, 100 / 3);
    pointer(window, 'pointermove', 1, 100 / 3);
    pointer(window, 'pointerup', 1, 100 / 3);
    await nextTick();
    expect(trimLabels(trim.root)).toEqual(['10.0s', '20.0s', '30.0s']);
  } finally {
    trim.app.unmount();
  }
});

test('dragging the end caps the selection at the 30s reference limit', async () => {
  const trim = mountTrim(10, 20, 80);
  try {
    trim.track.getBoundingClientRect = () => new window.DOMRect(0, 0, 100, 24);
    pointer(trim.track, 'pointerdown', 1, 95);
    pointer(window, 'pointermove', 1, 95);
    pointer(window, 'pointerup', 1, 95);
    await nextTick();
    expect(trimLabels(trim.root)).toEqual(['10.0s', '30.0s', '40.0s']);
  } finally {
    trim.app.unmount();
  }
});

test('dragging a thumb keeps tenth-of-a-second precision', async () => {
  const trim = mountTrim(0, 30, 60);
  try {
    trim.track.getBoundingClientRect = () => new window.DOMRect(0, 0, 100, 24);
    trim.endThumb.getBoundingClientRect = () => new window.DOMRect(42, 0, 16, 16);
    pointer(trim.endThumb, 'pointerdown', 1, 56);
    pointer(window, 'pointermove', 1, 26.5);
    pointer(window, 'pointerup', 1, 26.5);
    await nextTick();
    expect(trimLabels(trim.root)).toEqual(['0.0s', '12.3s', '12.3s']);
  } finally {
    trim.app.unmount();
  }
});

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


test('nested controls update an array item without changing its siblings or shape', () => {
  const root = fixture();
  const view = renderPluginUi(root, { nodes: [
    { type: 'input', key: 'name', bind: 'settings.items.0.name' },
    { type: 'input', key: 'missing', bind: 'settings.items.2.name' },
  ] }, { settings: { items: [{ name: 'Alice' }, { name: 'Bob' }] } });
  try {
    const name = query<HTMLInputElement>(root, '#name');
    const missing = query<HTMLInputElement>(root, '#missing');
    expect(name.value).toBe('Alice');
    name.value = 'Carol';
    name.dispatchEvent(new Event('input'));
    missing.value = 'Dani';
    missing.dispatchEvent(new Event('input'));
    expect(view.state).toEqual({ items: [{ name: 'Carol' }, { name: 'Bob' }] });
    expect(missing.value).toBe('');
  } finally {
    view.destroy();
  }
});

test('a resolved failed broker outcome displays feedback before a successful void retry', async () => {
  const root = fixture();
  let attempts = 0;
  const view = renderPluginUi(root, { nodes: [
    { type: 'button', key: 'run', action: { type: 'execute-action', actionType: 'demo.run' } },
  ] }, { settings: {}, executeAction: async () => {
    attempts += 1;
    return attempts === 1 ? { ok: false, error: 'Service unavailable' } : undefined;
  } });
  try {
    const run = query<HTMLButtonElement>(root, '#run');
    run.click();
    await Promise.resolve();
    expect(query(root, '[role=alert]').textContent).toBe('Service unavailable');
    expect(run.disabled).toBe(false);
    run.click();
    await Promise.resolve();
    expect(root.querySelector('[role=alert]')).toBeNull();
    expect(run.disabled).toBe(false);
  } finally {
    view.destroy();
  }
});

test('icons only render the fixed vocabulary and numeric geometry', () => {
  const root = fixture();
  root.innerHTML = icon('spinner', 18) + icon('missing-icon', Number.NaN);
  const [spinner, fallback] = [...root.querySelectorAll('svg')];
  expect(spinner?.getAttribute('class')).toBe('icon icon--spinner icon--spin');
  expect(spinner?.getAttribute('width')).toBe('18');
  expect(spinner?.querySelector('path')).not.toBeNull();
  expect(fallback?.getAttribute('class')).toBe('icon');
  expect(fallback?.getAttribute('width')).toBe('14');
  expect(fallback?.childElementCount).toBe(0);
});

test('trim bounds stay exact at fractional starts and on short tracks', async () => {
  for (const [start, max, key, expected] of [
    [2.2, 60, 'End', 30],
    [2.1, 60, 'Home', 2],
    [0, 0.75, 'End', 0.75],
  ] as const) {
    const trim = mountTrim(start, 5, max);
    try {
      press(trim.endThumb, key);
      await nextTick();
      expect(trim.start.value).toBe(start);
      expect(trim.duration.value).toBe(expected);
      expect(trim.start.value + trim.duration.value).toBeLessThanOrEqual(max);
    } finally {
      trim.app.unmount();
    }
  }
});

test('an initially unset select shows no saved choice and can commit its only enabled option', () => {
  const root = fixture();
  const view = renderPluginUi(root, { nodes: [
    { type: 'select', key: 'choice', bind: 'settings.choice', options: [{ value: 'only', label: 'Only' }] },
  ] }, { settings: {} });
  try {
    const select = query<HTMLSelectElement>(root, '#choice');
    expect(select.selectedIndex).toBe(0);
    expect(view.state).toEqual({});
    select.value = 'only';
    select.dispatchEvent(new Event('change'));
    expect(view.state).toEqual({ choice: 'only' });
  } finally {
    view.destroy();
  }
});

test('a binding blocked by the current configuration is disabled and re-enabled on update', () => {
  const root = fixture();
  const view = renderPluginUi(root, { nodes: [
    { type: 'input', key: 'parent', bind: 'settings.profile' },
    { type: 'input', key: 'child', bind: 'settings.profile.name' },
  ] }, { settings: { profile: null }, unavailableSettingLabel: 'Unavailable in this profile' });
  try {
    const child = query<HTMLInputElement>(root, '#child');
    const feedback = query<HTMLElement>(root, `#${child.getAttribute('aria-describedby')}`);
    expect(child.disabled).toBe(true);
    expect(feedback.hidden).toBe(false);
    expect(feedback.textContent).toBe('Unavailable in this profile');
    child.value = 'ignored';
    child.dispatchEvent(new Event('input'));
    expect(view.state).toEqual({ profile: null });

    view.updateSettings({ profile: { name: 'First' } });
    expect(child.value).toBe('First');
    expect(child.disabled).toBe(false);
    expect(child.hasAttribute('aria-describedby')).toBe(false);
    expect(feedback.hidden).toBe(true);

    const parent = query<HTMLInputElement>(root, '#parent');
    parent.value = 'new format';
    parent.dispatchEvent(new Event('input'));
    expect(child.disabled).toBe(true);
    expect(view.state).toEqual({ profile: 'new format' });
  } finally {
    view.destroy();
  }
});

test('an unknown initial tab falls back to the first available panel', async () => {
  const root = fixture();
  const view = renderPluginUi(root, { nodes: [
    { type: 'tabs', key: 'settings', active: 'removed', tabs: [
      { id: 'general', label: 'General', children: [] },
      { id: 'other', label: 'Other', children: [] },
    ] },
  ] }, { settings: {} });
  try {
    await Promise.resolve();
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect([...root.querySelectorAll<HTMLElement>('[role=tabpanel]')].map((panel) => panel.hidden)).toEqual([false, true]);
  } finally {
    view.destroy();
  }
});

test('short trim ranges advertise both thumbs inside their limits and only expand', async () => {
  const trim = mountTrim(5, 1, 30);
  try {
    expect(trim.startThumb.getAttribute('aria-valuemax')).toBe('5');
    expect(trim.endThumb.getAttribute('aria-valuemin')).toBe('6');
    press(trim.startThumb, 'ArrowRight');
    press(trim.endThumb, 'ArrowLeft');
    await nextTick();
    expect(trim.start.value).toBe(5);
    expect(trim.duration.value).toBe(1);
    press(trim.startThumb, 'ArrowLeft');
    await nextTick();
    expect(trim.start.value).toBe(4.9);
    expect(trim.start.value + trim.duration.value).toBe(6);
    press(trim.endThumb, 'ArrowRight');
    await nextTick();
    expect(trim.start.value).toBe(4.9);
    expect(trim.start.value + trim.duration.value).toBe(6.1);
  } finally {
    trim.app.unmount();
  }
});

test('JSX omits scalar boolean children without dropping zero, sibling text, or slots', () => {
  const root = fixture();
  const Slot = { setup: (_: unknown, { slots }: { slots: Record<string, () => unknown> }) => () => h('i', slots.default?.() as string) };
  const app = createApp({
    render: () => h('main', [
      jsx('div', { id: 'automatic', children: false }),
      createElement('div', { id: 'classic' }, true),
      jsx('div', { id: 'fragment', children: jsx(Fragment, { children: false }) }),
      jsx('div', { id: 'siblings', children: [true, 'ready', false, 0] }),
      jsx(Slot, { children: { default: () => 'from slot' } }),
    ]),
  });
  try {
    app.mount(root);
    expect(query(root, '#automatic').textContent).toBe('');
    expect(query(root, '#classic').textContent).toBe('');
    expect(query(root, '#fragment').textContent).toBe('');
    expect(query(root, '#siblings').textContent).toBe('ready0');
    expect(query(root, 'i').textContent).toBe('from slot');
  } finally {
    app.unmount();
  }
});

test('range fields disclose unrepresentable stored values and only save valid corrections', async () => {
  const root = fixture();
  const saved: unknown[] = [];
  const view = renderPluginUi(root, { nodes: [
    { type: 'range', key: 'gain', bind: 'settings.gain', min: 0, max: 1, step: 0.25 },
    { type: 'input', key: 'peer', bind: 'settings.gain', inputType: 'number' },
    { type: 'button', key: 'save', action: { type: 'save-settings' } },
  ] }, { settings: { gain: 2 }, saveSettings: (values) => { saved.push(values); } });
  try {
    const slider = query<HTMLInputElement>(root, '#gain');
    const peer = query<HTMLInputElement>(root, '#peer');
    const save = query<HTMLButtonElement>(root, '#save');
    expect(slider.valueAsNumber).toBe(1);
    expect(slider.getAttribute('aria-invalid')).toBe('true');
    expect(query<HTMLElement>(root, `#${slider.getAttribute('aria-describedby')}`).hidden).toBe(false);
    save.click();
    expect(saved).toEqual([]);
    expect(view.state.gain).toBe(2);
    expect(query(root, '[role=alert]').textContent).toContain('slider');

    slider.value = '0.5';
    slider.dispatchEvent(new Event('input'));
    expect(slider.hasAttribute('aria-invalid')).toBe(false);
    expect(peer.value).toBe('0.5');
    save.click();
    await Promise.resolve();
    expect(saved).toEqual([{ gain: 0.5 }]);
    expect(root.querySelector('[role=alert]')).toBeNull();

    view.updateSettings({ gain: 0.3 });
    expect(slider.getAttribute('aria-invalid')).toBe('true');
    save.click();
    expect(saved).toHaveLength(1);
    view.updateSettings({ gain: 0.75 });
    expect(slider.valueAsNumber).toBe(0.75);
    expect(slider.hasAttribute('aria-invalid')).toBe(false);
    save.click();
    expect(saved).toEqual([{ gain: 0.5 }, { gain: 0.75 }]);
  } finally {
    view.destroy();
  }
});

test('clearing a number saves null while a typed zero stays numeric across peers', async () => {
  const root = fixture();
  const saved: unknown[] = [];
  const view = renderPluginUi(root, { nodes: [
    { type: 'input', key: 'number', bind: 'settings.count', inputType: 'number' },
    { type: 'input', key: 'peer', bind: 'settings.count', inputType: 'number' },
    { type: 'button', key: 'save', action: { type: 'save-settings' } },
  ] }, { settings: { count: 4 }, saveSettings: (values) => { saved.push(values); } });
  try {
    const input = query<HTMLInputElement>(root, '#number');
    const peer = query<HTMLInputElement>(root, '#peer');
    const save = query<HTMLButtonElement>(root, '#save');
    input.value = '';
    input.dispatchEvent(new Event('input'));
    expect(peer.value).toBe('');
    save.click();
    await Promise.resolve();
    input.value = '0';
    input.dispatchEvent(new Event('input'));
    expect(peer.value).toBe('0');
    save.click();
    expect(saved).toEqual([{ count: null }, { count: 0 }]);
  } finally {
    view.destroy();
  }
});

test('keys are stable DOM anchors for card, stack, tabs and separator containers', async () => {
  const root = fixture();
  const view = renderPluginUi(root, { nodes: [
    { type: 'stack', key: 'layout', children: [
      { type: 'card', key: 'advanced', children: [{ type: 'separator', key: 'divider' }] },
      { type: 'tabs', key: 'settings', tabs: [{ id: 'panel', label: 'Settings', children: [] }] },
    ] },
  ] }, { settings: {} });
  try {
    await Promise.resolve();
    expect(query(root, '#layout > #advanced #divider').tagName).toBe('HR');
    expect(query(root, '#layout > #settings > [role=tablist]').parentElement?.id).toBe('settings');
    const ids = [...root.querySelectorAll('[id]')].map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
  } finally {
    view.destroy();
  }
});

test('a fixed slider can explicitly commit its displayed value and recover other settings saves', async () => {
  const root = fixture();
  const saved: unknown[] = [];
  const view = renderPluginUi(root, { nodes: [
    { type: 'range', key: 'gain', bind: 'settings.gain', min: 5, max: 5, step: 0.25 },
    { type: 'input', key: 'name', bind: 'settings.name' },
    { type: 'button', key: 'save', action: { type: 'save-settings' } },
  ] }, { settings: { gain: 4, name: 'initial' }, saveSettings: (values) => { saved.push(values); } });
  const findConfirm = () => [...root.querySelectorAll('button')].find((button) => button.textContent === 'Use displayed value');
  try {
    const gain = query<HTMLInputElement>(root, '#gain');
    const name = query<HTMLInputElement>(root, '#name');
    const save = query<HTMLButtonElement>(root, '#save');
    expect(gain.valueAsNumber).toBe(5);
    expect(gain.getAttribute('aria-invalid')).toBe('true');
    expect(view.state.gain).toBe(4);
    expect(findConfirm()).toBeDefined();
    expect(findConfirm()?.getAttribute('aria-describedby')).toBe(gain.getAttribute('aria-describedby'));

    name.value = 'edited';
    name.dispatchEvent(new Event('input'));
    save.click();
    expect(saved).toEqual([]);
    findConfirm()?.click();
    expect(gain.hasAttribute('aria-invalid')).toBe(false);
    expect(findConfirm()).toBeUndefined();
    save.click();
    expect(saved).toEqual([{ gain: 5, name: 'edited' }]);
    await Promise.resolve();

    view.updateSettings({ gain: 6, name: 'imported' });
    expect(findConfirm()).toBeDefined();
    findConfirm()?.click();
    save.click();
    expect(saved.at(-1)).toEqual({ gain: 5, name: 'imported' });
  } finally {
    view.destroy();
  }
});

test('the README tour prepare callbacks open the declared tab and modal', async () => {
  const root = fixture();
  const readme = readFileSync(new URL('../../packages/plugin-ui/README.md', import.meta.url), 'utf8');
  const examples = [...readme.matchAll(/```ts\n([\s\S]*?)```/g)].map(([, body]) => body!);
  const kit = examples.find((body) => body.includes('const view = renderPluginUi'));
  const tour = examples.find((body) => body.includes('import { startTour }'));
  expect(kit).toBeDefined();
  expect(tour).toBeDefined();
  // Execute the checked-in samples together. Capture the tour steps without
  // scheduling animation; invoke the prepare callbacks exactly as written.
  let steps: Array<{ prepare?: () => void }> = [];
  const view = Function('renderPluginUi', 'app', 'settings', 'broker', 'startTour',
    kit!.replace(/^import .*;\n/m, '') + tour!.replace(/^import .*;\n/m, '') + 'return view;',
  )(renderPluginUi, root, {}, {}, (configured: typeof steps) => { steps = configured; }) as ReturnType<typeof renderPluginUi>;
  const hash = window.location.hash;
  try {
    await Promise.resolve();
    steps[0]?.prepare?.();
    expect(query(root, '[role=tab]').getAttribute('aria-selected')).toBe('true');
    expect(query<HTMLElement>(root, '[role=tabpanel]').hidden).toBe(false);
    steps[2]?.prepare?.();
    expect(query<HTMLDialogElement>(root, '#guide-modal').open).toBe(true);
  } finally {
    window.location.hash = hash;
    view.destroy();
  }
});

test('a fixed slider can commit an unset or null value without changing an existing valid setting', () => {
  const root = fixture();
  const view = renderPluginUi(root, { nodes: [
    { type: 'range', key: 'gain', bind: 'settings.gain', min: 5, max: 5, step: 0.25 },
  ] }, { settings: {} });
  const confirm = () => root.querySelector<HTMLButtonElement>('button');
  try {
    const slider = query<HTMLInputElement>(root, '#gain');
    expect(slider.valueAsNumber).toBe(5);
    expect(view.state).toEqual({});
    expect(confirm()?.textContent).toBe('Use displayed value');
    confirm()?.click();
    expect(view.state.gain).toBe(5);
    expect(confirm()).toBeNull();

    view.updateSettings({ gain: null });
    expect(view.state.gain).toBeNull();
    expect(confirm()?.textContent).toBe('Use displayed value');
    confirm()?.click();
    expect(view.state.gain).toBe(5);
    expect(confirm()).toBeNull();

    view.updateSettings({ gain: 5 });
    expect(confirm()).toBeNull();
  } finally {
    view.destroy();
  }
});

test('trim controls wait for a finite track length and recover without emitting non-finite values', async () => {
  const trim = mountTrim(Number.NaN, Number.NaN, Number.NaN);
  try {
    expect(trim.startThumb.getAttribute('aria-disabled')).toBe('true');
    expect(trim.endThumb.getAttribute('aria-valuenow')).toBe('0');
    press(trim.endThumb, 'End');
    pointer(trim.track, 'pointerdown', 1, 25);
    expect(trim.values).toEqual([]);

    trim.trackLength.value = 5.25;
    await nextTick();
    expect(trim.startThumb.getAttribute('aria-disabled')).toBe('false');
    expect(trim.endThumb.getAttribute('aria-valuenow')).toBe('0');
    press(trim.endThumb, 'End');
    expect(trim.values).toEqual([['start', 0], ['duration', 5.25]]);

    trim.trackLength.value = Number.POSITIVE_INFINITY;
    await nextTick();
    press(trim.endThumb, 'ArrowLeft');
    expect(trim.values).toHaveLength(2);
    expect(trim.endThumb.getAttribute('aria-valuenow')).toBe('0');
  } finally {
    trim.app.unmount();
  }
});
