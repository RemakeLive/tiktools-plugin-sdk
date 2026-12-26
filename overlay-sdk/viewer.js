import { connectOverlay, localSource } from './dist/index.js';
const source = location.href;
history.replaceState(null, '', '/');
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
  const stream = localSource(source, state => {
    if (state === 'denied') show('Access denied', 'Use a fresh browser source URL.');
  });
  const stop = connectOverlay(stream, ({ name, data }) => {
    const label = data.gift || data.message;
    show(name, [data.name, label, data.count > 1 ? '×' + data.count : ''].filter(Boolean).join(' · '));
  });
  addEventListener('pagehide', stop, { once: true });
} catch {
  show('Missing access key', 'Open the private browser source URL.');
}
