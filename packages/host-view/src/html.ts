/** Experimental HTML/CSS/JS adapter. Guest script never runs in the browser. */
import type { ViewEvent } from './index.ts';

const tags = new Set('article aside button div fieldset footer form h1 h2 h3 header input label legend li main nav ol option output p section select small span strong textarea ul'.split(' '));
const attributes = new Set('aria-label aria-live aria-pressed class disabled for hidden id max min name placeholder role step title type value'.split(' '));
const styleProperties = new Set('align-items background background-color border border-color border-radius border-style border-width box-shadow color column-gap display flex flex-direction flex-wrap font-family font-size font-weight gap grid-template-columns height justify-content line-height margin margin-bottom margin-top max-width min-height opacity padding padding-inline row-gap text-align transition width'.split(' '));

type Handler = { element: Element; event: ViewEvent['type']; id: string };

export function prepareHtmlView(root: HTMLElement, html: string, css: string) {
  if (html.length > 65536 || css.length > 65536) throw new Error('Plugin asset exceeds preview limit');
  const document = root.ownerDocument;
  const template = document.createElement('template');
  template.innerHTML = html;
  const nodes = Array.from(template.content.querySelectorAll('*'));
  if (nodes.length > 512) throw new Error('Plugin view has too many elements');
  const elements = new Map<string, HTMLElement>();
  for (const node of nodes) {
    if (!tags.has(node.localName) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
      throw new Error('Unsupported plugin HTML element');
    }
    for (const attr of Array.from(node.attributes)) {
      if (!attributes.has(attr.name) || attr.value.length > 4096) {
        throw new Error('Unsupported plugin HTML attribute');
      }
    }
    if (node.localName === 'input' && !['text', 'range', 'number', 'checkbox'].includes(node.getAttribute('type') ?? 'text')) {
      throw new Error('Unsupported plugin input type');
    }
    if (node.localName === 'button') node.setAttribute('type', 'button');
    if (node.id) {
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(node.id) || elements.has(node.id)) throw new Error('Invalid plugin element ID');
      elements.set(node.id, node as HTMLElement);
    }
  }

  // Only allow simple local rules and a fixed set of presentational properties.
  // This is intentionally not arbitrary CSS or a general HTML sanitizer.
  if (/[@\\]|(?:url|image-set|var)\s*\(/i.test(css)) throw new Error('Unsupported plugin stylesheet');
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  for (const rule of Array.from(sheet.cssRules)) {
    if (!(rule instanceof CSSStyleRule) || /:host|::|:root/i.test(rule.selectorText)) throw new Error('Unsupported plugin CSS rule');
    for (let i = 0; i < rule.style.length; i++) {
      const property = rule.style.item(i);
      const value = rule.style.getPropertyValue(property);
      const family = property.startsWith('border-') && /^(?:border-(?:top|right|bottom|left)-(?:width|style|color)|border-(?:top|bottom)-(?:left|right)-radius)$/.test(property);
      if ((!styleProperties.has(property) && !family && !/^padding-(?:top|right|bottom|left)$/.test(property)) || /[@\\]|(?:url|image-set|var)\s*\(/i.test(value)) {
        throw new Error('Unsupported plugin CSS declaration: ' + property);
      }
    }
  }
  const handlers: Handler[] = [];
  const shadow = root.attachShadow({ mode: 'closed' });
  shadow.adoptedStyleSheets = [sheet];
  shadow.append(template.content);
  shadow.addEventListener('submit', event => event.preventDefault());

  function apply(raw: unknown, send: (event: ViewEvent) => void) {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid plugin view response');
    const { patches, listeners } = raw as { patches?: unknown; listeners?: unknown };
    if (!Array.isArray(patches) || patches.length > 1024 || !Array.isArray(listeners) || listeners.length > 512) throw new Error('Invalid plugin view response');
    const changes = patches.map(patch => {
      const element = elements.get(patch?.id);
      if (!element || typeof patch.text !== 'string' || patch.text.length > 4096 ||
          !['p', 'span', 'output', 'small', 'strong'].includes(element.localName)) throw new Error('Invalid plugin view patch');
      return { element, text: patch.text as string };
    });
    const next: Handler[] = [];
    for (const listener of listeners) {
      const element = elements.get(listener?.id);
      if (!element || !((listener.event === 'click' && element.localName === 'button') ||
        (listener.event === 'input' && ['input', 'textarea', 'select'].includes(element.localName)))) throw new Error('Invalid plugin event binding');
      next.push({ element, id: listener.id, event: listener.event });
    }
    for (const { element } of handlers) {
      const target = element as HTMLElement;
      target.onclick = null;
      target.oninput = null;
    }
    handlers.splice(0, handlers.length, ...next);
    for (const { element, text } of changes) element.textContent = text;
    for (const { element, id, event } of handlers) {
      const target = element as HTMLElement;
      if (event === 'click') target.onclick = () => send({ id, type: 'click' });
      else target.oninput = () => send({ id, type: 'input', value: (target as HTMLInputElement).value.slice(0, 4096) });
    }
  }
  return { apply };
}

/** Wrap site JavaScript in the worker's synchronous view entry point. */
export function buildHtmlGuest(script: string) {
  if (script.length > 131072) throw new Error('Plugin script exceeds preview limit');
  return `(() => {
    const elements = new Map();
    const listeners = new Map();
    const patches = new Map();
    const dom = Object.freeze({
      getElementById(id) {
        if (!elements.has(id)) {
          let textContent = '', value = '';
          elements.set(id, Object.freeze({
            get textContent() { return textContent; },
            set textContent(text) { textContent = String(text); patches.set(id, { id, text: textContent }); },
            get value() { return value; },
            set value(next) { value = String(next); },
            addEventListener(event, callback) { listeners.set(id + ':' + event, { id, event, callback }); }
          }));
        }
        return elements.get(id);
      }
    });
    ((document) => { "use strict";\n${script}\n})(dom);
    return event => {
      if (event) {
        const target = dom.getElementById(event.id);
        if (event.type === 'input') target.value = event.value;
        listeners.get(event.id + ':' + event.type)?.callback({ target });
      }
      const result = { patches: [...patches.values()], listeners: [...listeners.values()].map(({ id, event }) => ({ id, event })) };
      patches.clear();
      return result;
    };
  })()`;
}
