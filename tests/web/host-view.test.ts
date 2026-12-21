import { expect, test } from 'bun:test';
import { createHostView, validateView } from '../../packages/host-view/src/index.ts';
import type { ViewEvent } from '../../packages/host-view/src/index.ts';

test('renders a generic view, keeps input identity, and sends only control events', () => {
  const root = document.createElement('div');
  const events: ViewEvent[] = [];
  const view = createHostView(root, event => events.push(event));
  const input = { id: 'field', tag: 'input', value: 'first', on: 'input' };
  const button = { id: 'save', tag: 'button', text: 'Save', on: 'click' };
  const frame = { id: 'panel', tag: 'section', children: [input, button] };
  view.render(frame);
  const field = root.querySelector('input')!;
  field.value = 'second';
  field.dispatchEvent(new Event('input'));
  root.querySelector('button')!.click();
  view.render({ ...frame, children: [{ ...input, value: 'second' }, { ...button, disabled: true }] });
  expect(root.querySelector('input')).toBe(field);
  expect(root.querySelector('button')?.disabled).toBe(true);
  expect(events).toEqual([{ id: 'field', type: 'input', value: 'second' }, { id: 'save', type: 'click' }]);
  view.clear();
  expect(root.childElementCount).toBe(0);
});

test('rejects unsupported data before touching the existing view', () => {
  const root = document.createElement('div');
  const view = createHostView(root, () => {});
  const text = { id: 'text', tag: 'p', text: '<b>literal</b>' };
  view.render(text);
  expect(root.textContent).toBe('<b>literal</b>');
  expect(root.querySelector('b')).toBeNull();
  expect(() => view.render({ ...text, src: 'unsupported' })).toThrow();
  expect(() => validateView({ id: 'root', tag: 'section', children: [text, text] })).toThrow();
  expect(() => validateView({ id: 'label', tag: 'p', on: 'click' })).toThrow();
  expect(root.textContent).toBe('<b>literal</b>');
});
