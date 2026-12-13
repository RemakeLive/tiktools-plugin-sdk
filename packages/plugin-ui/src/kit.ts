import { ensurePluginUiUtilityStyles } from './styles.ts';

/** Declarative DOM kit for isolated plugin webviews. Unlike the host-rendered
 * manifest contract, this runs inside the sandboxed plugin document, so the
 * schema may be richer while remaining plain serializable data: plugins compose
 * inputs, selects, tabs, modals and actions instead of hand-writing markup. */

export type PluginKitValue = string | number | boolean;
export type PluginKitSettings = Record<string, unknown>;
export type PluginKitConfig = Record<string, unknown>;

export type PluginKitAction =
  | { type: 'save-settings' }
  | { type: 'execute-action'; actionType: string; config?: PluginKitConfig }
  | { type: 'open-modal'; target: string }
  | { type: 'close-modal'; target: string }
  | { type: 'start-tour'; id: string }
  | { type: 'emit'; event: string; payload?: PluginKitConfig };

interface NodeBase {
  key?: string;
  label?: string;
  title?: string;
}

export type PluginKitNode =
  | (NodeBase & { type: 'stack'; children: PluginKitNode[] })
  | (NodeBase & { type: 'card'; children: PluginKitNode[] })
  | (NodeBase & { type: 'heading'; text: string; level?: 1 | 2 | 3 })
  | (NodeBase & { type: 'text'; text: string })
  | (NodeBase & { type: 'status'; text: string; tone?: 'info' | 'ok' | 'error' })
  | (NodeBase & { type: 'separator' })
  | (NodeBase & {
      type: 'input';
      key: string;
      bind: string;
      inputType?: 'text' | 'url' | 'password' | 'number';
      placeholder?: string;
    })
  | (NodeBase & { type: 'textarea'; key: string; bind: string; placeholder?: string; rows?: number })
  | (NodeBase & {
      type: 'select';
      key: string;
      bind: string;
      options: Array<{ value: string; label: string; disabled?: boolean }>;
    })
  | (NodeBase & { type: 'checkbox'; key: string; bind: string })
  | (NodeBase & { type: 'range'; key: string; bind: string; min?: number; max?: number; step?: number })
  | (NodeBase & { type: 'button'; key: string; action?: PluginKitAction; variant?: 'default' | 'primary' | 'danger' })
  | (NodeBase & {
      type: 'tabs';
      key: string;
      hash?: boolean;
      active?: string;
      tabs: Array<{ id: string; label: string; children: PluginKitNode[] }>;
    })
  | (NodeBase & { type: 'modal'; key: string; title: string; children: PluginKitNode[] });

export interface PluginUiDefinition {
  nodes: PluginKitNode[];
}

export interface PluginKitActionOutcome {
  ok: boolean;
  error?: string | null;
  summary?: string;
}

export interface PluginUiKitContext {
  settings: PluginKitSettings;
  /** Optional localized description for a setting that cannot be edited. */
  unavailableSettingLabel?: string;
  /** Optional localized message for a saved range value the slider cannot show. */
  invalidRangeSettingLabel?: string;
  /** Optional localized label for confirming a fixed range's displayed value. */
  confirmFixedRangeLabel?: string;
  saveSettings?: (values: PluginKitSettings) => void | Promise<unknown>;
  /** A failed outcome is shown like a rejected callback; void is success. */
  executeAction?: (
    actionType: string,
    config: PluginKitConfig,
  ) => void | PluginKitActionOutcome | Promise<unknown>;
  startTour?: (id: string) => void | Promise<unknown>;
  emit?: (event: string, payload: PluginKitConfig) => void | Promise<unknown>;
}

export interface PluginUiKitHandle {
  readonly root: HTMLElement;
  readonly state: PluginKitSettings;
  updateSettings(settings: PluginKitSettings): void;
  showTab(tabsKey: string, tabId: string): void;
  openModal(key: string): void;
  closeModal(key: string): void;
  setText(key: string, text: string): void;
  destroy(): void;
}

const ROOT_CLASSES = 'ui-plugin-root';
const STACK_CLASSES = 'ui-plugin-stack';
const CARD_CLASSES = 'ui-plugin-card';
const HEADING_CLASSES = 'ui-plugin-heading';
const TEXT_WRAP_CLASSES = 'ui-plugin-text-wrap';
const MUTED_TEXT_CLASSES = 'ui-plugin-muted';
const STATUS_CLASSES = 'ui-plugin-muted';
const STATUS_OK_CLASSES = 'ui-plugin-status-ok';
const STATUS_ERROR_CLASSES = 'ui-plugin-status-error';
const SEPARATOR_CLASSES = 'ui-plugin-separator';
const FIELD_CLASSES = 'ui-plugin-field';
const CHECKBOX_FIELD_CLASSES = 'ui-plugin-checkbox-field';
const FIELD_LABEL_CLASSES = 'ui-plugin-field-label';
const INPUT_CLASSES = 'ui-plugin-input';
const TEXTAREA_CLASSES = 'ui-plugin-textarea';
const SELECT_CLASSES = 'ui-plugin-select';
const CHECKBOX_CLASSES = 'ui-plugin-checkbox';
const BUTTON_CLASSES = 'ui-plugin-button';
const BUTTON_PRIMARY_CLASSES = 'ui-plugin-button-primary';
const BUTTON_DANGER_CLASSES = 'ui-plugin-button-danger';
const TABS_CLASSES = 'ui-plugin-tabs';
const TAB_LIST_CLASSES = 'ui-plugin-tab-list';
const TAB_CLASSES = 'ui-plugin-tab';
const TAB_ACTIVE_CLASSES = 'ui-plugin-tab-active';
const MODAL_BODY_CLASSES = 'ui-plugin-modal-body';
const TAB_PANEL_CLASSES = 'ui-plugin-tab-panel';
const TAB_PANEL_HIDDEN_CLASSES = 'hidden';
const MODAL_CLASSES = 'ui-plugin-modal';
const UNAVAILABLE_SETTING_LABEL = 'This setting is unavailable for the current configuration.';
const INVALID_RANGE_SETTING_LABEL = 'Correct the slider value before saving this setting.';
const CONFIRM_FIXED_RANGE_LABEL = 'Use displayed value';
const INVALID_NUMBER_SETTING_LABEL = 'Enter a valid number or clear the field before saving.';

const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const INPUT_TYPES = new Set(['text', 'url', 'password', 'number']);

function validKey(key: string | undefined, required = false): key is string {
  if (key === undefined) return !required;
  return KEY_PATTERN.test(key);
}

function assertKey(key: string | undefined, required = false): void {
  if (!validKey(key, required)) throw new Error(`invalid plugin UI key \`${key ?? '(missing)'}\``);
}

function validateNodes(nodes: PluginKitNode[], keys = new Set<string>()): void {
  for (const node of nodes) {
    assertKey(node.key);
    if (node.key) {
      if (keys.has(node.key)) throw new Error(`duplicate plugin UI key \`${node.key}\``);
      keys.add(node.key);
    }
    if ('bind' in node) pathSegments(node.bind);
    if ((node.type === 'input' || node.type === 'textarea' || node.type === 'select' || node.type === 'checkbox' || node.type === 'range' || node.type === 'button') && !node.key) {
      throw new Error(`${node.type} nodes need a stable key`);
    }
    if (node.type === 'input' && node.inputType !== undefined && !INPUT_TYPES.has(node.inputType)) {
      throw new Error(`unsupported input type \`${node.inputType}\``);
    }
    if (node.type === 'stack' || node.type === 'card' || node.type === 'modal') validateNodes(node.children, keys);
    if (node.type === 'tabs') {
      assertKey(node.key, true);
      if (!node.tabs.length) throw new Error('tabs nodes need at least one tab');
      const tabIds = new Set<string>();
      for (const tab of node.tabs) {
        assertKey(tab.id, true);
        if (tabIds.has(tab.id)) throw new Error(`duplicate plugin UI tab id \`${tab.id}\``);
        tabIds.add(tab.id);
        validateNodes(tab.children, keys);
      }
    }
  }
}

function objectRecord(value: unknown): value is PluginKitSettings {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function arrayIndex(container: unknown[], segment: string): number | undefined {
  if (!/^(0|[1-9][0-9]*)$/.test(segment)) return undefined;
  const index = Number(segment);
  return index < container.length && Object.hasOwn(container, index) ? index : undefined;
}

function isSettingsContainer(value: unknown): value is PluginKitSettings | unknown[] {
  return Array.isArray(value) || objectRecord(value);
}

function readSetting(container: PluginKitSettings | unknown[], segment: string): unknown {
  if (Array.isArray(container)) {
    const index = arrayIndex(container, segment);
    return index === undefined ? undefined : container[index];
  }
  return Object.hasOwn(container, segment) ? container[segment] : undefined;
}

function readPath(source: PluginKitSettings, binding: string): unknown {
  let current: unknown = source;
  for (const segment of pathSegments(binding)) {
    if (!isSettingsContainer(current)) return undefined;
    current = readSetting(current, segment);
  }
  return current;
}

function pathSegments(binding: string): string[] {
  const prefix = 'settings.';
  if (!binding.startsWith(prefix)) throw new Error(`invalid plugin UI binding \`${binding}\``);
  const segments = binding.slice(prefix.length).split('.');
  if (segments.some((segment) => !segment)) throw new Error(`invalid plugin UI binding \`${binding}\``);
  if (segments.some((segment) => segment.includes('__proto__') || segment === 'constructor' || segment === 'prototype')) {
    throw new Error(`unsafe settings path \`${binding}\``);
  }
  return segments;
}

type SettingsDestination =
  | { array: false; container: PluginKitSettings; key: string; tail: string[] }
  | { array: true; container: unknown[]; key: number; tail: string[] };

function resolveDestination(target: PluginKitSettings, binding: string): SettingsDestination | undefined {
  const segments = pathSegments(binding);
  let current: PluginKitSettings | unknown[] = target;
  for (const [depth, segment] of segments.entries()) {
    const leaf = depth === segments.length - 1;
    const index = Array.isArray(current) ? arrayIndex(current, segment) : undefined;
    if (Array.isArray(current) && index === undefined) return undefined;
    const existing = readSetting(current, segment);
    if (!leaf && isSettingsContainer(existing)) {
      current = existing;
      continue;
    }
    // An absent object branch can be created; existing values and array
    // shapes cannot be replaced just to traverse a binding.
    if (!leaf && existing !== undefined) return undefined;
    const tail = segments.slice(depth + 1);
    if (Array.isArray(current)) return { array: true, container: current, key: index!, tail };
    return { array: false, container: current, key: segment, tail };
  }
}

function writePath(target: PluginKitSettings, binding: string, value: unknown): boolean {
  const destination = resolveDestination(target, binding);
  if (!destination) return false;
  const replacement = destination.tail.reduceRight<unknown>((nested, key) => ({ [key]: nested }), value);
  if (destination.array) destination.container[destination.key] = replacement;
  else destination.container[destination.key] = replacement;
  return true;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function controlId(key: string): string {
  return key;
}

function modalId(key: string): string {
  return key;
}

// Public keys must start with a letter. Prefix the owner length so that
// owner/child keys containing dashes cannot alias another generated ID.
function generatedId(kind: string, owner: string, child = ''): string {
  return `__plugin-ui-${kind}-${owner.length}-${owner}-${child}`;
}

type BoundControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type BoundField = { label: HTMLLabelElement; feedback: HTMLElement; confirm?: HTMLButtonElement };

export function renderPluginUi(
  root: HTMLElement,
  definition: PluginUiDefinition,
  context: PluginUiKitContext,
): PluginUiKitHandle {
  validateNodes(definition.nodes);
  ensurePluginUiUtilityStyles();
  const state: PluginKitSettings = structuredClone(context.settings);
  const cleanups: Array<() => void> = [];
  const texts = new Map<string, HTMLElement>();
  const tabs = new Map<string, { active: string; initial: string; buttons: Map<string, HTMLButtonElement>; panels: Map<string, HTMLElement>; hash: boolean }>();
  const modals = new Map<string, HTMLDialogElement>();
  const boundControls = new Map<string, Map<BoundControl, BoundField>>();

  const invalidRanges = new Set<HTMLInputElement>();

  function updateFieldFeedback(control: BoundControl, { label, feedback }: BoundField, message: string | null): void {
    feedback.hidden = message === null;
    if (message === null) {
      control.removeAttribute('aria-describedby');
      return;
    }
    feedback.textContent = message;
    if (!feedback.parentElement) label.insertAdjacentElement('afterend', feedback);
    control.setAttribute('aria-describedby', feedback.id);
  }

  function syncControl(control: BoundControl, bind: string, editable: boolean, field: BoundField, preserveValue = false): void {
    control.disabled = !editable;
    let message = editable ? null : context.unavailableSettingLabel ?? UNAVAILABLE_SETTING_LABEL;
    let canConfirmFixedRange = false;
    if (!preserveValue || !editable || (control instanceof HTMLInputElement && control.type === 'range')) {
      const value = readPath(state, bind);
      if (control instanceof HTMLInputElement && control.type === 'checkbox') control.checked = value === true;
      else if (control instanceof HTMLInputElement && control.type === 'range') {
        control.value = typeof value === 'number' && Number.isFinite(value) ? String(value) : control.min;
        // Browsers may clamp or snap a range to the permitted values.
        // Keep the saved value intact and make the mismatch explicit.
        const invalid = editable && value != null && (
          typeof value !== 'number' || value !== control.valueAsNumber || control.validity.stepMismatch
        );
        canConfirmFixedRange = editable && (invalid || value == null)
          && Number(control.min) === Number(control.max)
          && Number.isFinite(control.valueAsNumber) && !control.validity.stepMismatch;
        if (invalid) {
          invalidRanges.add(control);
          control.setAttribute('aria-invalid', 'true');
          message = context.invalidRangeSettingLabel ?? INVALID_RANGE_SETTING_LABEL;
        } else {
          invalidRanges.delete(control);
          control.removeAttribute('aria-invalid');
        }
      } else if (control instanceof HTMLSelectElement) {
        const selectValue = typeof value === 'string' || typeof value === 'number' ? String(value) : undefined;
        // A missing or unlisted value is visibly unset until the user selects a value.
        const index = Array.from(control.options).findIndex((option, index) => index > 0 && option.value === selectValue);
        control.selectedIndex = index < 0 ? 0 : index;
      } else control.value = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    }
    updateFieldFeedback(control, field, message);
    if (canConfirmFixedRange && control instanceof HTMLInputElement) {
      if (!field.confirm) {
        const button = element('button', BUTTON_CLASSES, context.confirmFixedRangeLabel ?? CONFIRM_FIXED_RANGE_LABEL);
        button.type = 'button';
        button.addEventListener('click', () => {
          // The user explicitly accepts the displayed value even though a
          // fixed slider cannot produce a value-changing input event.
          if (field.confirm === button && !control.disabled) {
            writeControl(control, bind, control.valueAsNumber);
            control.focus();
          }
        });
        field.confirm = button;
        (field.feedback.parentElement ? field.feedback : field.label).insertAdjacentElement('afterend', button);
      }
      if (message === null) field.confirm.removeAttribute('aria-describedby');
      else field.confirm.setAttribute('aria-describedby', field.feedback.id);
    } else if (field.confirm) {
      field.confirm.remove();
      delete field.confirm;
    }
  }

  function syncAllControls(origin?: BoundControl, changedBind?: string): void {
    for (const [bind, controls] of boundControls) {
      // A change can only affect the value or writability of bindings on
      // the same path, its ancestors, or its descendants.
      if (changedBind && bind !== changedBind && !bind.startsWith(`${changedBind}.`) && !changedBind.startsWith(`${bind}.`)) continue;
      const editable = resolveDestination(state, bind) !== undefined;
      for (const [control, feedback] of controls) syncControl(control, bind, editable, feedback, control === origin);
    }
  }

  function writeControl(control: BoundControl, bind: string, value: PluginKitValue | null): void {
    if (!writePath(state, bind, value)) {
      syncAllControls(undefined, bind);
      return;
    }
    syncAllControls(control, bind);
  }

  function showTab(tabsKey: string, tabId: string, updateHash = true): void {
    const entry = tabs.get(tabsKey);
    if (!entry || !entry.panels.has(tabId)) return;
    entry.active = tabId;
    for (const [id, button] of entry.buttons) {
      button.setAttribute('aria-selected', String(id === tabId));
      button.className = id === tabId ? TAB_ACTIVE_CLASSES : TAB_CLASSES;
    }
    for (const [id, panel] of entry.panels) {
      panel.hidden = id !== tabId;
      panel.classList.toggle(TAB_PANEL_HIDDEN_CLASSES, id !== tabId);
    }
    if (entry.hash && updateHash && window.location.hash !== `#${tabId}`) window.location.hash = tabId;
  }

  function openModal(key: string): void {
    const dialog = modals.get(key);
    if (dialog && !dialog.open) dialog.showModal();
  }

  function closeModal(key: string): void {
    const dialog = modals.get(key);
    if (dialog?.open) dialog.close();
  }

  async function runAction(
    node: Extract<PluginKitNode, { type: 'button' }>,
    button: HTMLButtonElement,
    feedback: HTMLElement,
  ): Promise<void> {
    const action = node.action ?? { type: 'emit', event: node.key } satisfies PluginKitAction;
    button.disabled = true;
    try {
      if (action.type === 'save-settings') {
        if (invalidRanges.size) throw new Error(context.invalidRangeSettingLabel ?? INVALID_RANGE_SETTING_LABEL);
        for (const controls of boundControls.values()) {
          for (const control of controls.keys()) {
            if (control instanceof HTMLInputElement && control.type === 'number' && !control.disabled && control.validity.badInput) {
              throw new Error(INVALID_NUMBER_SETTING_LABEL);
            }
          }
        }
        await context.saveSettings?.(structuredClone(state));
      }
      if (action.type === 'execute-action') {
        const outcome = await context.executeAction?.(action.actionType, action.config ?? {});
        if (objectRecord(outcome) && outcome.ok === false) {
          const message = typeof outcome.error === 'string' && outcome.error.trim() ? outcome.error
            : typeof outcome.summary === 'string' && outcome.summary.trim() ? outcome.summary
            : 'Plugin action failed';
          throw new Error(message);
        }
      }
      if (action.type === 'open-modal') openModal(action.target);
      if (action.type === 'close-modal') closeModal(action.target);
      if (action.type === 'start-tour') await context.startTour?.(action.id);
      if (action.type === 'emit') await context.emit?.(action.event, action.payload ?? {});
      feedback.textContent = '';
      feedback.remove();
      button.removeAttribute('aria-describedby');
    } catch (error) {
      if (root.contains(button)) {
        // Attach the live region before updating it so the failure is announced.
        if (!feedback.parentElement) button.insertAdjacentElement('afterend', feedback);
        feedback.textContent = error instanceof Error && error.message ? error.message : 'Plugin action failed';
        button.setAttribute('aria-describedby', feedback.id);
      }
    } finally {
      button.disabled = false;
    }
  }

  function labeledControl(
    node: NodeBase & { key: string; bind: string; label?: string },
    control: BoundControl,
  ): HTMLElement {
    const checkbox = control instanceof HTMLInputElement && control.type === 'checkbox';
    const wrapper = element('label', checkbox ? CHECKBOX_FIELD_CLASSES : FIELD_CLASSES);
    wrapper.htmlFor = controlId(node.key);
    const caption = element('span', FIELD_LABEL_CLASSES, node.label ?? node.title ?? node.key);
    control.id = controlId(node.key);
    control.dataset.pluginUiBind = node.bind;
    const controls = boundControls.get(node.bind) ?? new Map<BoundControl, BoundField>();
    const feedback = element('span', MUTED_TEXT_CLASSES);
    feedback.id = generatedId('setting-unavailable', node.key);
    feedback.hidden = true;
    controls.set(control, { label: wrapper, feedback });
    boundControls.set(node.bind, controls);
    if (checkbox) wrapper.append(control, caption);
    else wrapper.append(caption, control);
    return wrapper;
  }

  function renderChildren(children: PluginKitNode[], parent: HTMLElement): void {
    for (const child of children) parent.append(renderNode(child));
  }

  function renderNode(node: PluginKitNode): HTMLElement {
    if (node.key) assertKey(node.key);
    switch (node.type) {
      case 'stack': {
        const container = element('section', STACK_CLASSES);
        if (node.key) container.id = node.key;
        renderChildren(node.children, container);
        return container;
      }
      case 'card': {
        const container = element('section', CARD_CLASSES);
        if (node.key) container.id = node.key;
        if (node.title) container.append(element('h2', HEADING_CLASSES, node.title));
        const body = element('div', STACK_CLASSES);
        renderChildren(node.children, body);
        container.append(body);
        return container;
      }
      case 'heading': {
        const level = node.level ?? 2;
        const tag = level === 1 ? 'h1' : level === 2 ? 'h2' : 'h3';
        const heading = element(tag, HEADING_CLASSES, node.text);
        if (node.key) {
          heading.id = node.key;
          texts.set(node.key, heading);
        }
        return heading;
      }
      case 'text': {
        const container = element('section', TEXT_WRAP_CLASSES);
        if (node.title) container.append(element('h3', HEADING_CLASSES, node.title));
        const text = element('p', MUTED_TEXT_CLASSES, node.text);
        if (node.key) {
          text.id = node.key;
          texts.set(node.key, text);
        }
        container.append(text);
        return container;
      }
      case 'status': {
        const status = element('p', node.tone === 'ok' ? STATUS_OK_CLASSES : node.tone === 'error' ? STATUS_ERROR_CLASSES : STATUS_CLASSES, node.text);
        status.setAttribute('role', 'status');
        if (node.key) {
          status.id = node.key;
          texts.set(node.key, status);
        }
        return status;
      }
      case 'separator': {
        const separator = element('hr', SEPARATOR_CLASSES);
        if (node.key) separator.id = node.key;
        return separator;
      }
      case 'input': {
        const input = element('input', INPUT_CLASSES);
        input.type = node.inputType ?? 'text';
        input.autocomplete = 'off';
        if (node.placeholder) input.placeholder = node.placeholder;
        input.addEventListener('input', () => {
          if (input.type !== 'number') writeControl(input, node.bind, input.value);
          else if (!input.validity.badInput) {
            if (input.value === '') writeControl(input, node.bind, null);
            else if (Number.isFinite(input.valueAsNumber)) writeControl(input, node.bind, input.valueAsNumber);
          }
        });
        return labeledControl(node, input);
      }
      case 'textarea': {
        const textarea = element('textarea', TEXTAREA_CLASSES);
        textarea.rows = node.rows ?? 3;
        if (node.placeholder) textarea.placeholder = node.placeholder;
        textarea.addEventListener('input', () => writeControl(textarea, node.bind, textarea.value));
        return labeledControl(node, textarea);
      }
      case 'select': {
        const select = element('select', SELECT_CLASSES);
        // A disabled blank placeholder has no save value and no localized
        // text requirement. The wrapping label still names the control.
        const unset = element('option', '', '');
        unset.disabled = true;
        unset.hidden = true;
        unset.value = '';
        select.append(unset);
        for (const option of node.options) {
          const item = element('option', '', option.label);
          item.value = option.value;
          item.disabled = option.disabled === true;
          select.append(item);
        }
        select.addEventListener('change', () => {
          if (select.selectedIndex > 0) writeControl(select, node.bind, select.value);
        });
        return labeledControl(node, select);
      }
      case 'checkbox': {
        const input = element('input', CHECKBOX_CLASSES);
        input.type = 'checkbox';
        input.addEventListener('change', () => writeControl(input, node.bind, input.checked));
        return labeledControl(node, input);
      }
      case 'range': {
        const input = element('input', INPUT_CLASSES);
        input.type = 'range';
        input.min = String(node.min ?? 0);
        input.max = String(node.max ?? 1);
        input.step = String(node.step ?? 0.01);
        input.addEventListener('input', () => writeControl(input, node.bind, Number(input.value)));
        return labeledControl(node, input);
      }
      case 'button': {
        const button = element('button', node.variant === 'primary' ? BUTTON_PRIMARY_CLASSES : node.variant === 'danger' ? BUTTON_DANGER_CLASSES : BUTTON_CLASSES, node.title ?? node.label ?? node.key);
        button.type = 'button';
        button.id = node.key;
        const feedback = element('p', STATUS_ERROR_CLASSES);
        feedback.id = generatedId('action-error', node.key);
        feedback.setAttribute('role', 'alert');
        button.addEventListener('click', () => void runAction(node, button, feedback));
        return button;
      }
      case 'tabs': {
        const container = element('section', TABS_CLASSES);
        container.id = node.key;
        const list = element('div', TAB_LIST_CLASSES);
        list.setAttribute('role', 'tablist');
        const initial = (node.tabs.find(({ id }) => id === node.active) ?? node.tabs[0]!).id;
        const entry = { active: initial, initial, buttons: new Map<string, HTMLButtonElement>(), panels: new Map<string, HTMLElement>(), hash: node.hash === true };
        tabs.set(node.key, entry);
        const panels = element('div', TABS_CLASSES);
        for (const tab of node.tabs) {
          const button = element('button', TAB_CLASSES, tab.label);
          button.type = 'button';
          button.id = generatedId('tab', node.key, tab.id);
          button.setAttribute('role', 'tab');
          button.setAttribute('aria-controls', generatedId('panel', node.key, tab.id));
          button.addEventListener('click', () => showTab(node.key, tab.id));
          entry.buttons.set(tab.id, button);
          list.append(button);
          const panel = element('section', TAB_PANEL_CLASSES);
          panel.id = generatedId('panel', node.key, tab.id);
          panel.setAttribute('role', 'tabpanel');
          panel.setAttribute('aria-labelledby', button.id);
          panel.hidden = tab.id !== initial;
          panel.classList.toggle(TAB_PANEL_HIDDEN_CLASSES, panel.hidden);
          renderChildren(tab.children, panel);
          entry.panels.set(tab.id, panel);
          panels.append(panel);
        }
        container.append(list, panels);
        queueMicrotask(() => {
          const routed = entry.hash ? window.location.hash.slice(1) : '';
          showTab(node.key, entry.panels.has(routed) ? routed : entry.active, false);
        });
        return container;
      }
      case 'modal': {
        const dialog = element('dialog', MODAL_CLASSES);
        dialog.id = modalId(node.key);
        const title = element('h2', HEADING_CLASSES, node.title);
        title.id = generatedId('modal-title', node.key);
        dialog.setAttribute('aria-labelledby', title.id);
        dialog.append(title);
        const body = element('div', MODAL_BODY_CLASSES);
        renderChildren(node.children, body);
        dialog.append(body);
        modals.set(node.key, dialog);
        return dialog;
      }
    }
  }

  root.textContent = '';
  const container = element('div', ROOT_CLASSES);
  renderChildren(definition.nodes, container);
  root.append(container);
  syncAllControls();

  const onHashChange = (): void => {
    const id = window.location.hash.slice(1);
    for (const [key, entry] of tabs) {
      const target = id || entry.initial;
      if (entry.hash && entry.panels.has(target)) showTab(key, target, false);
    }
  };
  window.addEventListener('hashchange', onHashChange);
  cleanups.push(() => window.removeEventListener('hashchange', onHashChange));

  return {
    root,
    state,
    updateSettings(settings) {
      const replacement = structuredClone(settings);
      for (const key of Object.keys(state)) delete state[key];
      Object.assign(state, replacement);
      syncAllControls();
    },
    showTab: (tabsKey, tabId) => showTab(tabsKey, tabId),
    openModal,
    closeModal,
    setText(key, text) {
      const target = texts.get(key);
      if (target) target.textContent = text;
    },
    destroy() {
      for (const cleanup of cleanups) cleanup();
      boundControls.clear();
      invalidRanges.clear();
      root.textContent = '';
    },
  };
}
