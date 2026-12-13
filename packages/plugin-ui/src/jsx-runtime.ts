/** Vue JSX runtime for install-time-lowered plugin components. */
import { Fragment, h } from 'vue';
import type { Component } from 'vue';

export { Fragment };

function createVNode(type: string | Component | typeof Fragment, props: Record<string, unknown>, children: unknown) {
  // Vue's array child normalization omits booleans, but passing a scalar
  // boolean to h() otherwise renders it as text.
  const child = typeof children === 'boolean' ? null : children;
  const normalized = type === Fragment
    ? (Array.isArray(child) ? child : child == null ? [] : [child])
    : child;
  return Reflect.apply(h, null, [type, props, normalized]);
}

export function jsx(
  type: string | Component | typeof Fragment,
  props: Record<string, unknown>,
  key?: unknown,
) {
  const { children, ...normalized } = props;
  if (key !== undefined) normalized.key = key;
  return createVNode(type, normalized, children);
}

export function jsxs(
  type: string | Component | typeof Fragment,
  props: Record<string, unknown>,
  key?: unknown,
) {
  return jsx(type, props, key);
}

export function jsxDEV(
  type: string | Component | typeof Fragment,
  props: Record<string, unknown>,
  key?: unknown,
) {
  return jsx(type, props, key);
}

/** React-compatible root export used by the automatic runtime when a key
 * follows a spread prop. Vue accepts `key` through the props object. */
export function createElement(
  type: string | Component | typeof Fragment,
  props: Record<string, unknown> | null = null,
  ...children: unknown[]
) {
  const { children: propChild, ...normalized } = props ?? {};
  let child = propChild;
  if (children.length === 1) {
    child = children[0];
  } else if (children.length > 1) {
    child = children;
  }
  return createVNode(type, normalized, child);
}
