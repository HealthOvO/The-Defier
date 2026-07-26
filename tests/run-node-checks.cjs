const { spawnSync } = require('node:child_process');
const path = require('node:path');

const nodeChecks = require('./node-check-manifest.cjs');
const root = path.resolve(__dirname, '..');

for (const relativePath of nodeChecks) {
  const result = spawnSync(process.execPath, [relativePath], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
  });

  if (result.error) {
    throw result.error;
  }

  if (result.signal) {
    process.kill(process.pid, result.signal);
    process.exit(1);
  }

  if (result.status !== 0) {
    process.exit(result.status);
  }
}

console.log('All node checks passed.');
