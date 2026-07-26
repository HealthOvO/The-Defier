const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const deployScript = fs.readFileSync(path.join(root, 'scripts', 'deploy-production.sh'), 'utf8');
const agentGuide = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
const deployGuide = fs.readFileSync(path.join(root, 'docs', 'production_deploy.md'), 'utf8');

function assertSafeBackendRsync(source, label) {
  assert.match(source, /rsync[\s\S]*--delete/, `${label} should keep backend cleanup explicit`);
  assert.match(
    source,
    /--exclude=(?:'|")\/node_modules(?:'|")/,
    `${label} must exclude the root node_modules entry even when it is a symlink`,
  );
  assert.match(source, /--exclude=(?:'|")db\/\*\.sqlite(?:'|")/, `${label} must preserve the SQLite database`);
  assert.match(source, /--exclude=(?:'|")db\/\*\.sqlite-\*(?:'|")/, `${label} must preserve SQLite WAL and SHM sidecars`);
  assert.match(source, /--exclude=(?:'|")backend\.log(?:'|")/, `${label} must preserve the production log`);
}

assertSafeBackendRsync(deployScript, 'production deploy script');
assertSafeBackendRsync(agentGuide, 'repository deployment instructions');
assertSafeBackendRsync(deployGuide, 'production deployment guide');
assert.doesNotMatch(
  deployScript,
  /--exclude=(?:'|")node_modules\/(?:'|")/,
  'directory-only node_modules exclusion is unsafe when the local entry is a symlink',
);
assert.doesNotMatch(
  deployGuide,
  /--exclude=(?:'|")node_modules\/(?:'|")/,
  'deployment guide must not preserve the unsafe directory-only node_modules exclusion',
);

console.log('Production deploy safety checks passed.');
