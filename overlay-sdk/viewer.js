import { connectOverlay, localSource } from './dist/index.js';
// This standalone origin serves only the bundled viewer. Keep the fragment
// private to its tab so a reload can reconnect without exposing it in the URL.
const fragment = location.hash;
history.replaceState(null, '', '/');
const storageKey = 'overlay-source';
let source = fragment;
try {
  if (!source && performance.getEntriesByType('navigation')[0]?.type === 'reload') {
    source = sessionStorage.getItem(storageKey) || '';
  }
  sessionStorage.removeItem(storageKey);
} catch { /* Storage may be disabled in embedded browsers. */ }
const output = document.querySelector('output');
let hide;
const show = (title, text) => {
  clearTimeout(hide);
  output.querySelector('strong').textContent = title;
  output.querySelector('span').textContent = text;
  output.hidden = false;
  hide = setTimeout(() => { output.hidden = true; }, 3500);
};
try {
  const stream = localSource(location.origin + '/' + source, state => {
    if (state === 'denied') show('Access denied', 'Use a fresh browser source URL.');
  });
  try { sessionStorage.setItem(storageKey, source); } catch { /* Use the original URL to reopen. */ }
  const stop = connectOverlay(stream, ({ name, data }) => {
    const label = data.gift || data.message;
    show(name, [data.name, label, data.count > 1 ? '×' + data.count : ''].filter(Boolean).join(' · '));
  });
  addEventListener('pagehide', stop, { once: true });
} catch {
  show('Missing access key', 'Open the private browser source URL.');
}
