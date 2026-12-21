/** Data-only view contract shared with the host, never executable markup. */
export const HOST_VIEW_VERSION = 1;
const tags = ['section', 'div', 'p', 'h2', 'button', 'label', 'input', 'output'] as const;
type Tag = (typeof tags)[number];
export interface ViewNode {
  id: string;
  tag: Tag;
  text?: string;
  children?: ViewNode[];
  disabled?: boolean;
  pressed?: boolean;
  label?: string;
  value?: string;
  on?: 'click' | 'input';
}
export type ViewEvent =
  | { id: string; type: 'click' }
  | { id: string; type: 'input'; value: string };

const keys = new Set(['id', 'tag', 'text', 'children', 'disabled', 'pressed', 'label', 'value', 'on']);

export function validateView(input: unknown): asserts input is ViewNode {
  const seen = new Set<string>();
  function visit(value: unknown, depth: number): void {
    if (depth > 24 || seen.size >= 1024 || !value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Invalid host view node or limit exceeded');
    }
    const node = value as Record<string, unknown>;
    if (Object.keys(node).some(key => !keys.has(key))
      || typeof node.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(node.id)
      || seen.has(node.id) || !tags.includes(node.tag as Tag)) {
      throw new Error('Invalid or repeated host view node');
    }
    seen.add(node.id);
    for (const key of ['disabled', 'pressed'] as const) {
      if (node[key] !== undefined && (typeof node[key] !== 'boolean'
        || (key === 'pressed' ? node.tag !== 'button' : node.tag !== 'button' && node.tag !== 'input'))) {
        throw new Error('Invalid host view control attribute');
      }
    }
    for (const key of ['text', 'label', 'value'] as const) {
      if (node[key] !== undefined && (typeof node[key] !== 'string' || node[key].length > 4096)) {
        throw new Error('Invalid host view text');
      }
    }
    if ((node.on !== undefined && !((node.on === 'click' && node.tag === 'button')
      || (node.on === 'input' && node.tag === 'input')))
      || (node.value !== undefined && node.tag !== 'input')
      || (node.tag === 'input' && (node.text !== undefined || node.children !== undefined))
      || (node.children !== undefined && (node.text !== undefined || !Array.isArray(node.children)))) {
      throw new Error('Invalid host view structure');
    }
    if (Array.isArray(node.children)) for (const child of node.children) visit(child, depth + 1);
  }
  visit(input, 0);
}

/** Mount into a dedicated host element. No guest HTML, CSS, or DOM references. */
export function createHostView(root: HTMLElement, send: (event: ViewEvent) => void) {
  const doc = root.ownerDocument;
  const ids = new WeakMap<Element, string>();
  function update(parent: HTMLElement, nodes: ViewNode[]): void {
    const old = new Map(Array.from(parent.children).map(el => [ids.get(el), el as HTMLElement]));
    for (const [index, node] of nodes.entries()) {
      const prior = old.get(node.id);
      const el = prior?.localName === node.tag ? prior : doc.createElement(node.tag);
      if (prior && prior !== el) prior.remove();
      old.delete(node.id);
      ids.set(el, node.id);
      if (node.label !== undefined) el.setAttribute('aria-label', node.label);
      else el.removeAttribute('aria-label');
      if (node.pressed !== undefined) el.setAttribute('aria-pressed', String(node.pressed));
      else el.removeAttribute('aria-pressed');
      if (node.tag === 'button' || node.tag === 'input') {
        const control = el as HTMLButtonElement | HTMLInputElement;
        control.disabled = node.disabled ?? false;
        control.type = node.tag === 'button' ? 'button' : 'text';
      }
      if (node.tag === 'input') {
        const input = el as HTMLInputElement;
        input.maxLength = 4096;
        if (input.value !== (node.value ?? '')) input.value = node.value ?? '';
      }
      el.onclick = node.on === 'click' ? () => send({ id: node.id, type: 'click' }) : null;
      el.oninput = node.on === 'input' ? () => send({ id: node.id, type: 'input',
        value: (el as HTMLInputElement).value.slice(0, 4096) }) : null;
      if (node.children !== undefined) {
        for (const child of Array.from(el.childNodes)) if (child.nodeType !== 1) child.remove();
        update(el, node.children);
      } else if (el.childElementCount || el.textContent !== (node.text ?? '')) {
        el.textContent = node.text ?? '';
      }
      if (parent.children[index] !== el) parent.insertBefore(el, parent.children[index] ?? null);
    }
    for (const el of old.values()) el.remove();
  }
  return {
    render(tree: unknown) {
      validateView(tree);
      update(root, [tree]);
    },
    clear() { root.replaceChildren(); },
  };
}
export { prepareHtmlView, buildHtmlGuest } from "./html.ts";
