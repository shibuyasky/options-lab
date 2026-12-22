import {spawnSync} from 'node:child_process';
import {readdirSync} from 'node:fs';

const node = process.execPath;
const flags = ['--experimental-strip-types', '--test'];
const run = args => {
  const result = spawnSync(node, args, {stdio: 'inherit'});
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = result.status ?? 1;
};

// Node's test runner opens pipes for its workers. Some restricted Windows
// accounts can launch processes only with inherited handles. Preserve one
// process per test file there, since suites set independent module state.
if (process.platform === 'win32' && spawnSync(node, ['-v']).error?.code === 'EPERM') {
  const files = readdirSync('tests').filter(name => name.endsWith('.test.ts')).sort();
  if (!files.length) throw new Error('No application tests found');
  console.log('Running', files.length, 'test files with inherited handles');
  for (const file of files) run([...flags, '--experimental-test-isolation=none', 'tests/' + file]);
} else {
  run([...flags, 'tests/*.test.ts']);
}
