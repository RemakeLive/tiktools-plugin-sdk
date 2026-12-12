import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const output = resolve(process.argv[2] ?? 'artifacts');
await mkdir(output, { recursive: true });
for (const pkg of ['plugin-sdk', 'plugin-ui']) {
  const result = Bun.spawnSync(
    ['npm', 'pack', `./packages/${pkg}`, '--pack-destination', output, '--ignore-scripts'],
    { cwd: resolve(import.meta.dir, '..'), stdout: 'inherit', stderr: 'inherit' },
  );
  if (!result.success) throw new Error(`Could not pack ${pkg}: exit ${result.exitCode}`);
}
