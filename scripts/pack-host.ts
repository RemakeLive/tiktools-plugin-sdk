/** Build the static modules served under /__tiktools/ by offline plugin hosts. */
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const output = resolve(process.argv[2] ?? 'host-artifacts');
const ui = join(root, 'packages/plugin-ui');
const { version } = await Bun.file(join(ui, 'package.json')).json();
const stage = await mkdtemp(join(tmpdir(), 'tiktools-host-'));
const modules = join(stage, 'plugin-ui');
const tour = Bun.resolveSync('@remakelive/tour-engine', ui);
const vue = dirname(Bun.resolveSync('vue/package.json', root));
const scanner = new Bun.Transpiler({ loader: 'js' });

try {
  await mkdir(output, { recursive: true });
  await mkdir(modules);
  await writeFile(join(stage, 'package.json'), JSON.stringify({
    name: '@tiktools/plugin-ui-host', version, private: true, type: 'module', license: 'MIT',
  }, null, 2) + '\n');
  await copyFile(join(root, 'LICENSE'), join(stage, 'LICENSE'));
  await copyFile(join(vue, 'LICENSE'), join(stage, 'LICENSE.vue'));
  await copyFile(join(vue, 'dist/vue.esm-browser.prod.js'), join(stage, 'vue.js'));
  await copyFile(join(ui, 'node_modules/@remakelive/tour-engine/LICENSE'), join(stage, 'LICENSE.tour'));
  await copyFile(tour, join(modules, 'tour.js'));
  await copyFile(join(ui, 'src/kit.css'), join(modules, 'kit.css'));

  // Keep a single instance of Vue, the broker and the tour engine on the page.
  const names = ['broker', 'icons', 'guides', 'kit', 'styles', 'utility.generated', 'jsx-runtime'];
  await Bun.build({
    entrypoints: names.map(name => join(ui, 'src', name + '.ts')),
    target: 'browser', outdir: modules,
    plugins: [{
      name: 'host-module-urls',
      setup(build) {
        build.onResolve({ filter: /^vue$/ }, () => ({ path: '../vue.js', external: true }));
        build.onResolve({ filter: /^\.\/.*\.ts$/ }, ({ path }) => ({
          path: path.slice(0, -3) + '.js', external: true,
        }));
      },
    }],
  });

  // Old hosts expect a standalone broker without the optional Vue JSX helper.
  const entry = join(stage, 'legacy.ts');
  await writeFile(entry, `export {
    BROKER_API_VERSION, HOST_LOCALE_TOPIC, HOST_THEME_TOPIC, HOST_TOUR_START_TOPIC,
    FRAME_GUIDE_PUBLISHER, PluginBroker, createBrokerClient
  } from ${JSON.stringify(join(ui, 'src/broker.ts'))};\n`);
  await Bun.build({ entrypoints: [entry], target: 'browser', outdir: stage, naming: 'broker.js' });
  await rm(entry);
  for (const file of ['broker.js', 'plugin-ui/tour.js', ...names.map(name => 'plugin-ui/' + name + '.js')]) {
    const path = join(stage, file);
    const { imports, exports } = scanner.scan(await readFile(path, 'utf8'));
    if (file === 'broker.js' && (imports.length || !exports.includes('createBrokerClient'))) {
      throw new Error('Expected a standalone legacy broker');
    }
    if (file === 'plugin-ui/tour.js' && (imports.length || !exports.includes('startTour'))) {
      throw new Error('Expected a standalone tour engine');
    }
    for (const item of imports) {
      if (!item.path.startsWith('.') || !await Bun.file(resolve(dirname(path), item.path)).exists()) {
        throw new Error('Missing host module ' + item.path);
      }
    }
  }
  const pack = Bun.spawnSync([process.execPath, 'pm', 'pack', '--ignore-scripts', '--destination', output], {
    cwd: stage, stdout: 'inherit', stderr: 'inherit',
  });
  if (!pack.success) throw new Error('Host packaging failed');
} finally {
  await rm(stage, { recursive: true, force: true });
}
