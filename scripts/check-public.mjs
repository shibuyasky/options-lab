import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const site = 'https://options-lab.invalid';
for (const file of readdirSync(publicDir, { recursive: true })) {
  if (file.endsWith('.html')) {
    const html = readFileSync(join(publicDir, file), 'utf8');
    const page = new URL(file.replaceAll('\\', '/'), site);
    for (const [, reference] of html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi)) {
      const asset = new URL(reference, page);
      if (asset.origin === site && !statSync(join(publicDir, decodeURIComponent(asset.pathname)), {throwIfNoEntry: false})?.isFile()) {
        throw new Error(`${file} references a missing public asset: ${reference}`);
      }
    }
  }
  if (!file.endsWith('.js')) continue;
  const result = spawnSync(process.execPath, ['--check', join(publicDir, file)], {
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
