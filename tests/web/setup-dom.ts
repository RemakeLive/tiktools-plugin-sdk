import { readFile } from 'node:fs/promises';
import { compileScript, parse } from '@vue/compiler-sfc';
import { plugin } from 'bun';
import { Window } from 'happy-dom';

const dom = new Window({ url: 'https://fixture.test/' });
for (const name of [
  'window', 'document', 'Element', 'HTMLElement', 'HTMLInputElement', 'HTMLSelectElement',
  'HTMLTextAreaElement', 'SVGElement', 'Event', 'PointerEvent', 'KeyboardEvent',
]) {
  Reflect.set(globalThis, name, name === 'window' ? dom : Reflect.get(dom, name));
}

plugin({
  name: 'vue-test-sfc',
  setup(build) {
    build.onLoad({ filter: /\.vue$/ }, async ({ path }) => {
      const { descriptor, errors } = parse(await readFile(path, 'utf8'), { filename: path });
      if (errors.length) throw new Error(String(errors[0]));
      const script = compileScript(descriptor, { id: path, inlineTemplate: true });
      return { contents: script.content, loader: 'ts' };
    });
  },
});
