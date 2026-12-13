import { expect, test } from 'bun:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  actionConfig,
  actionResult,
  actionType,
  audioPlay,
  definePlugin,
  emit,
  MAX_POLL_EVENTS,
  pollResult,
  type PluginCall,
  type PluginCallResult,
  type AudioPlayIntent,
  type EventEnrichmentResult,
} from '../../packages/plugin-sdk/src/plugin.ts';

test('action helpers build the host wire format', () => {
  expect(actionResult('done', { logs: ['ok'] })).toEqual({ summary: 'done', logs: ['ok'] });
  expect(emit('hotkey.pressed', { key: 'k' })).toEqual({
    type: 'emit',
    data: { eventType: 'hotkey.pressed', data: { key: 'k' } },
  });
  expect(audioPlay('/sounds/a.wav', { volume: 0.5, overlap: 'restart' })).toEqual({
    type: 'audio-play',
    data: { fileRef: { path: '/sounds/a.wav' }, volume: 0.5, overlap: 'restart' },
  });
});

test('poll results stay within the host limit', () => {
  expect(pollResult([{ type: 'timer.tick', data: {} }])).toEqual({ events: [{ type: 'timer.tick', data: {} }] });
  const tooMany = Array.from({ length: MAX_POLL_EVENTS + 1 }, () => ({ type: 'timer.tick', data: {} }));
  expect(() => pollResult(tooMany)).toThrow(RangeError);
});

test('definePlugin keeps the guest object and calls dispatch by type', async () => {
  const plugin = definePlugin({
    call(request) {
      if (request.type !== 'action') return {};
      return actionResult(String(actionConfig(request).message ?? ''));
    },
  });
  const call: PluginCall = { type: 'action', action: { typeId: 'acme.say', config: { message: 'hi' } } };
  expect(actionType(call)).toBe('acme.say');
  expect(await plugin.call(call, {})).toEqual({ summary: 'hi' });
  expect(await plugin.call({ type: 'poll' }, {})).toEqual({});
  expect(actionConfig({ type: 'poll' })).toEqual({});
});

const PARSER_KEYS = [
  'schemaVersion',
  'id',
  'name',
  'version',
  'description',
  'longDescription',
  'icon',
  'tags',
  'runtime',
  'entry',
  'trust',
  'capabilities',
  'capabilityProviders',
  'permissions',
  'protocolVersion',
  'abiVersion',
  'targets',
  'actionTypes',
  'cliCommands',
  'eventTypes',
  'eventSubscriptions',
  'processorTypes',
  'autocomplete',
  'settings',
  'http',
  'templates',
  'pages',
  'ui',
  'nativeAddons',
  'nativeLibs',
  'publisher',
  'authors',
  'license',
  'homepage',
  'repository',
  'engines',
  'dependencies',
  'categories',
  'changelog',
];

type ManifestSchema = {
  properties: Record<string, unknown>;
  required: string[];
};

test('the manifest schema covers every key the host parser reads', () => {
  const schemaPath = join(import.meta.dir, '..', '..', 'packages', 'plugin-sdk', 'plugin.schema.json');
  const schema: ManifestSchema = JSON.parse(readFileSync(schemaPath, 'utf8'));
  for (const key of PARSER_KEYS) expect(Object.keys(schema.properties)).toContain(key);
  expect(schema.required).toEqual(['schemaVersion', 'id', 'name', 'version', 'runtime']);
});

test('action and enrichment results preserve structured host wire fields', () => {
  expect(actionResult('done', { result: { ok: true } })).toEqual({
    summary: 'done',
    result: { ok: true },
  });
  const enrichment = {
    views: { voice: { text: 'Hola', source: 'test', confidence: 0.85, pronunciation: { ipa: 'ola', confidence: 0.75 } } },
    decision: { schemaVersion: 1, status: 'provisional', action: 'review', targets: ['feed'], decider: { kind: 'processor', id: 'test' } },
  } satisfies EventEnrichmentResult;
  expect(enrichment.views.voice.pronunciation.confidence).not.toBe(enrichment.views.voice.confidence);
  expect(enrichment.decision.targets).toEqual(['feed']);
});

test('the manifest schema accepts host UI defaults and changelog extension variants', () => {
  const schemaPath = join(import.meta.dir, '..', '..', 'packages', 'plugin-sdk', 'plugin.schema.json');
  const schema: {
    properties: {
      ui: { required?: string[]; properties: { apiVersion: { const: number }; mode: { enum: string[] } } };
      changelog: { pattern: string };
    };
  } = JSON.parse(readFileSync(schemaPath, 'utf8'));
  expect(schema.properties.ui.required).toEqual(['pages']);
  expect(schema.properties.ui.properties.apiVersion.const).toBe(1);
  expect(schema.properties.ui.properties.mode.enum).toEqual(['declarative', 'webview']);
  const suffix = new RegExp(schema.properties.changelog.pattern);
  expect(['CHANGELOG.md', 'CHANGELOG.MD', 'changes.Md'].every((name) => suffix.test(name))).toBe(true);
  expect(suffix.test('CHANGELOG.md.bak')).toBe(false);
});


test('manifest validation permits entry-less declarative plugins and portable targets only where supported', () => {
  const schemaPath = join(import.meta.dir, '..', '..', 'packages', 'plugin-sdk', 'plugin.schema.json');
  const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
  const check = new Ajv2020({ strictRequired: false }).compile(schema);
  const base = { schemaVersion: 3, id: 'acme.demo', name: 'Demo', version: '1.0.0' };
  const declarative = { ...base, runtime: 'declarative' };
  expect(check(declarative)).toBe(true);
  expect(check({ ...declarative, entry: '', targets: ['linux', 'darwin', 'win32'] })).toBe(true);
  expect(check({ ...declarative, targets: ['linux-x64-gnu', 'darwin-arm64-darwin', 'win32-arm64-msvc'] })).toBe(true);
  expect(check({ ...declarative, targets: ['linux-anywhere'] })).toBe(false);
  for (const runtime of ['native', 'process', 'napi-vm', 'wasm']) {
    expect(check({ ...base, runtime })).toBe(false);
    expect(check({ ...base, runtime, entry: '' })).toBe(false);
    expect(check({ ...base, runtime, entry: 'dist/plugin' })).toBe(true);
  }
});


test('actionConfig passes only JSON maps through to the caller', () => {
  const request = (config: unknown): PluginCall => JSON.parse(JSON.stringify({
    type: 'action',
    action: { config },
  }));
  const nested = { settings: { enabled: true } };
  expect(actionConfig(request(nested))).toEqual(nested);
  for (const config of [null, undefined, ['setting'], 'setting', true, 0]) {
    expect(actionConfig(request(config))).toEqual({});
  }
});

test('category validation allows the host trim and ASCII normalization without opening the category list', () => {
  const schemaPath = join(import.meta.dir, '..', '..', 'packages', 'plugin-sdk', 'plugin.schema.json');
  const schema = JSON.parse(readFileSync(schemaPath, 'utf8'));
  const check = new Ajv2020({ strictRequired: false }).compile(schema);
  const manifest = { schemaVersion: 3, id: 'acme.demo', name: 'Demo', version: '1.0.0', runtime: 'declarative' };
  expect(check({ ...manifest, categories: [' Audio ', '\tCHAT\n', '\u0085AI\u3000'] })).toBe(true);
  expect(check({ ...manifest, categories: ['Podcast'] })).toBe(false);
});

test('manifest UI validates host defaults and page body/entry rules', () => {
  const schema = JSON.parse(readFileSync(join(import.meta.dir, '../../packages/plugin-sdk/plugin.schema.json'), 'utf8'));
  const check = new Ajv2020({ strictRequired: false }).compile(schema);
  const manifest = { schemaVersion: 3, id: 'acme.demo', name: 'Demo', version: '1.0.0', runtime: 'declarative' };
  const page = { id: 'main', title: { default: 'Settings' } };
  const withBody = { ...page, body: {
    type: 'stack',
    children: [{ type: 'text', text: { default: 'Plugin settings' } }],
  } };
  const webview = { mode: 'webview', entry: 'ui/dist/index.html', pages: [page] };
  for (const ui of [
    { pages: [withBody] },
    { apiVersion: 1, mode: 'declarative', entry: null, pages: [withBody] },
    webview,
    { ...webview, pages: [{ ...page, body: null }] },
  ]) {
    expect(check({ ...manifest, ui }), JSON.stringify(check.errors)).toBe(true);
  }
  for (const ui of [
    {}, { pages: [] }, { pages: Array.from({ length: 17 }, (_, i) => ({ ...withBody, id: `page-${i}` })) },
    { pages: [page] }, { entry: 'ui/index.html', pages: [withBody] },
    { ...webview, entry: undefined }, { ...webview, pages: [withBody] },
    { ...webview, entry: 'assets/index.html' }, { ...webview, entry: 'ui/dist/index.js' },
  ]) {
    expect(check({ ...manifest, ui }), JSON.stringify(ui)).toBe(false);
  }
});

test('native library metadata follows the selected provider, defaulting to npm', () => {
  const schema = JSON.parse(readFileSync(join(import.meta.dir, '../../packages/plugin-sdk/plugin.schema.json'), 'utf8'));
  const check = new Ajv2020({ strictRequired: false }).compile(schema);
  const manifest = {
    schemaVersion: 3, id: 'acme.demo', name: 'Demo', version: '1.0.0', runtime: 'napi-vm', entry: 'dist/plugin.js',
  };
  const base = { package: 'fixture-pkg', version: '1.2.3' };
  const github = { provider: 'github', repo: 'acme/demo', tag: 'v1.2.3', binary: 'demo' };
  for (const entry of [base, { ...base, provider: 'npm' }, { ...base, ...github }]) {
    expect(check({ ...manifest, nativeLibs: [entry] }), JSON.stringify(check.errors)).toBe(true);
  }
  for (const entry of [
    { ...base, provider: 'github' }, { ...base, ...github, repo: undefined },
    { ...base, ...github, tag: undefined }, { ...base, ...github, binary: undefined },
    { ...base, ...github, repo: 'acme' }, { ...base, ...github, tag: '' }, { ...base, ...github, binary: '' },
    { ...base, repo: github.repo }, { ...base, provider: 'npm', binary: github.binary },
  ]) {
    expect(check({ ...manifest, nativeLibs: [entry] }), JSON.stringify(entry)).toBe(false);
  }
});

test('CLI command descriptors support optional aliases and validate host field bounds', () => {
  const schema = JSON.parse(readFileSync(join(import.meta.dir, '../../packages/plugin-sdk/plugin.schema.json'), 'utf8'));
  const check = new Ajv2020({ strictRequired: false }).compile(schema);
  const manifest = {
    schemaVersion: 3, id: 'acme.demo', name: 'Demo', version: '1.0.0', runtime: 'declarative',
    actionTypes: [{ id: 'demo.ping' }],
  };
  const command = { id: 'ping_1', actionType: 'demo.ping', description: 'Ping the service' };
  const accept = (cliCommands: unknown) => check({ ...manifest, cliCommands });
  expect(accept([command])).toBe(true);
  expect(accept([{ ...command, alias: 'ping-demo' }])).toBe(true);
  expect(accept([])).toBe(true);
  for (const invalid of [
    'ping', { id: 'ping' }, { ...command, description: undefined }, { ...command, actionType: '' },
    { ...command, id: 'Ping' }, { ...command, id: 'ping\n' }, { ...command, id: 'a'.repeat(65) },
    { ...command, alias: 'bad_alias' }, { ...command, alias: '' }, { ...command, alias: 'a'.repeat(65) },
    { ...command, actionType: 'a'.repeat(129) }, { ...command, description: 'a'.repeat(257) },
  ]) expect(accept([invalid]), JSON.stringify(invalid)).toBe(false);
  expect(accept(Array.from({ length: 129 }, () => command))).toBe(false);
});

test('the native library schema accepts exact versions but never ranges or tags', () => {
  const schema = JSON.parse(readFileSync(join(import.meta.dir, '../../packages/plugin-sdk/plugin.schema.json'), 'utf8'));
  const check = new Ajv2020({ strictRequired: false }).compile(schema);
  const manifest = {
    schemaVersion: 3, id: 'acme.demo', name: 'Demo', version: '1.0.0', runtime: 'napi-vm',
    entry: 'dist/plugin.js',
  };
  const accept = (version: string) => check({ ...manifest, nativeLibs: [{ package: 'fixture-pkg', version }] });
  for (const version of [
    '1.2.3', '1.2.3-alpha.1', '1.2.3+fixture.2', '1.2.3-rc.1+build.2', '01.2.3', '1.2.3+' + 'x'.repeat(58),
  ]) expect(accept(version), version).toBe(true);
  for (const version of [
    '', '^1.2.3', '~1.0', '1.2.*', '1.2', 'v1.2.3', 'next', '1.2.3\n', '1.2.3 test', '1.2.3+' + 'x'.repeat(59),
  ]) expect(accept(version), version).toBe(false);
});

test('package entries and changelogs follow the host relative-path rules', () => {
  const schema = JSON.parse(readFileSync(join(import.meta.dir, '../../packages/plugin-sdk/plugin.schema.json'), 'utf8'));
  const check = new Ajv2020({ strictRequired: false }).compile(schema);
  const base = { schemaVersion: 3, id: 'acme.demo', name: 'Demo', version: '1.0.0' };
  const process = { ...base, runtime: 'process' };
  const declarative = { ...base, runtime: 'declarative' };
  for (const entry of ['plugin', 'dist/plugin', 'dist\\plugin', './dist\\plugin', 'dist/./plugin', '..plugin']) {
    expect(check({ ...process, entry }), entry).toBe(true);
  }
  for (const entry of ['.', '..', '../plugin', 'dist\\..\\plugin', '/plugin', '\\plugin', 'C:\\plugin', 'https://host/plugin', 'dist//plugin', 'dist/', 'dist/part\0name']) {
    expect(check({ ...process, entry }), JSON.stringify(entry)).toBe(false);
    expect(check({ ...declarative, entry }), JSON.stringify(entry)).toBe(false);
  }
  expect(check(process)).toBe(false);
  expect(check({ ...process, entry: '' })).toBe(false);
  expect(check(declarative)).toBe(true);
  expect(check({ ...declarative, entry: '' })).toBe(true);
  for (const changelog of ['CHANGELOG.md', 'notes/changes.MD', '.\\notes\\changes.Md']) {
    expect(check({ ...declarative, changelog }), changelog).toBe(true);
  }
  for (const changelog of ['../CHANGELOG.md', 'notes/../changes.md', '/changes.md', 'C:\\changes.md', 'notes//changes.md', 'notes/changes.txt', 'notes/changes.md\n', 'x'.repeat(254) + '.md']) {
    expect(check({ ...declarative, changelog }), JSON.stringify(changelog)).toBe(false);
  }
});

test('translation locale names match the host lowercase ASCII rule', () => {
  const schema = JSON.parse(readFileSync(join(import.meta.dir, '../../packages/plugin-sdk/plugin.schema.json'), 'utf8'));
  const check = new Ajv2020({ strictRequired: false }).compile(schema);
  const manifest = { schemaVersion: 3, id: 'acme.demo', name: 'Demo', version: '1.0.0', runtime: 'declarative' };
  const acceptsLocale = (locale: string) => check({ ...manifest, translations: { [locale]: { 'acme.demo.title': 'Olá' } } });
  for (const locale of ['en', 'pt-br', 'zh-hant', 'x1', 'a' + '1'.repeat(15)]) expect(acceptsLocale(locale), locale).toBe(true);
  for (const locale of ['', 'a', 'pt-BR', 'PT', 'pt_br', '1pt', 'pü', 'en\n', 'a' + '1'.repeat(16)]) {
    expect(acceptsLocale(locale), JSON.stringify(locale)).toBe(false);
  }
});

test('only napi-vm manifests may declare a nonempty native add-on or library list', () => {
  const schema = JSON.parse(readFileSync(join(import.meta.dir, '../../packages/plugin-sdk/plugin.schema.json'), 'utf8'));
  const check = new Ajv2020({ strictRequired: false }).compile(schema);
  const base = { schemaVersion: 3, id: 'acme.demo', name: 'Demo', version: '1.0.0', entry: 'dist/plugin' };
  for (const runtime of ['process', 'declarative', 'native', 'wasm', 'napi-vm']) {
    const manifest = { ...base, runtime };
    expect(check({ ...manifest, nativeAddons: [], nativeLibs: [] }), runtime).toBe(true);
    expect(check({ ...manifest, nativeAddons: [{ package: 'fixture-pkg', root: 'native/fixture' }] }), runtime).toBe(runtime === 'napi-vm');
    expect(check({ ...manifest, nativeLibs: [{ package: 'fixture-pkg', version: '1.2.3' }] }), runtime).toBe(runtime === 'napi-vm');
  }
});

test('the editor rejects non-package native specifiers in both declarations', () => {
  const schema = JSON.parse(readFileSync(join(import.meta.dir, '../../packages/plugin-sdk/plugin.schema.json'), 'utf8'));
  const check = new Ajv2020({ strictRequired: false }).compile(schema);
  const manifest = { schemaVersion: 3, id: 'acme.demo', name: 'Demo', version: '1.0.0', runtime: 'napi-vm', entry: 'dist/plugin' };
  const accept = (name: string, expected: boolean) => {
    expect(check({ ...manifest, nativeAddons: [{ package: name, root: 'native/pkg' }] }), JSON.stringify(name)).toBe(expected);
    expect(check({ ...manifest, nativeLibs: [{ package: name, version: '1.2.3' }] }), JSON.stringify(name)).toBe(expected);
  };
  for (const name of ['fixture-pkg', '@scope/pkg', '@scope/pkg-name', 'a'.repeat(256)]) accept(name, true);
  for (const name of ['', '@', '@/pkg', '@scope/', 'pkg/module', '@scope/pkg/module', '@scope/..', './pkg', '#alias',
    '/pkg', 'scope\\pkg', 'pkg:name', 'p kg', 'p\u0085kg', 'p\0kg', 'pkg\n', 'a'.repeat(257)]) accept(name, false);
});

test('explicit helper arguments take precedence even when typed options carry those fields', () => {
  const priorResult: PluginCallResult = { summary: 'old', logs: ['ok'] };
  const priorAudio: AudioPlayIntent = { fileRef: { path: '/old.wav' }, volume: 0.5, overlap: 'restart' };
  expect(actionResult('new', priorResult)).toEqual({ summary: 'new', logs: ['ok'] });
  expect(audioPlay('/new.wav', priorAudio)).toEqual({
    type: 'audio-play',
    data: { fileRef: { path: '/new.wav' }, volume: 0.5, overlap: 'restart' },
  });
});
