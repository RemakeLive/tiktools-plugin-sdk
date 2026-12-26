import { constants } from 'node:fs';
import { copyFile, mkdir, rm } from 'node:fs/promises';

await mkdir('overlay-artifacts', { recursive: true });
await copyFile('LICENSE', 'overlay-sdk/LICENSE', constants.COPYFILE_EXCL);
try {
  const result = Bun.spawnSync([process.execPath, 'pm', 'pack', '--ignore-scripts', '--destination', '../overlay-artifacts'], {
    cwd: 'overlay-sdk', stdout: 'inherit', stderr: 'inherit',
  });
  if (!result.success) throw Error('Overlay SDK packaging failed');
} finally {
  await rm('overlay-sdk/LICENSE');
}
