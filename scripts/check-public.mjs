import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
for (const file of readdirSync(publicDir, { recursive: true })) {
  if (!file.endsWith('.js')) continue;
  const result = spawnSync(process.execPath, ['--check', join(publicDir, file)], {
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
