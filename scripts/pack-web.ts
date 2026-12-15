import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const output = resolve(process.argv[2] ?? 'artifacts');
await mkdir(output, { recursive: true });
const root = resolve(import.meta.dir, '..');
const license = await readFile(resolve(root, 'LICENSE'));
for (const pkg of ['plugin-sdk', 'plugin-ui']) {
  const packageLicense = await readFile(resolve(root, 'packages', pkg, 'LICENSE'));
  if (!license.equals(packageLicense)) throw new Error(`License notice is out of sync: ${pkg}`);
  const result = Bun.spawnSync(
    ['npm', 'pack', `./packages/${pkg}`, '--pack-destination', output, '--ignore-scripts'],
    { cwd: root, stdout: 'inherit', stderr: 'inherit' },
  );
  if (!result.success) throw new Error(`Could not pack ${pkg}: exit ${result.exitCode}`);
}
