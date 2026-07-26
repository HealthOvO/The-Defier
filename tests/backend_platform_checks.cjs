const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const sqlite3 = require('../server/node_modules/sqlite3').verbose();
const { getSchemaStatus } = require('../server/services/platform/schema-status');

const PORT = Number(process.env.BACKEND_PLATFORM_TEST_PORT || 9022);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DB_PATH = process.env.BACKEND_PLATFORM_DB_PATH
  || path.join(os.tmpdir(), `the-defier-backend-platform-${process.pid}.sqlite`);
const JWT_SECRET = 'platform-jwt-secret-32-characters';
const HMAC_SECRET = 'platform-hmac-secret-32-characters';

async function request(pathname, options = {}) {
  const res = await fetch(`${BASE_URL}${pathname}`, {
    method: options.method || 'GET',
    headers: options.headers || undefined
  });
  let payload = null;
  try {
    payload = await res.json();
  } catch (error) {
    payload = null;
  }
  return { status: res.status, ok: res.ok, headers: res.headers, payload };
}

function dbGet(sql, params = []) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(DB_PATH);
    db.get(sql, params, (err, row) => {
      db.close();
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function dbRun(sql, params = []) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(DB_PATH);
    db.run(sql, params, function(err) {
      db.close();
      if (err) reject(err);
      else resolve(this);
    });
  });
}

async function inspectSchemaStatus() {
  const db = new sqlite3.Database(DB_PATH);
  try {
    return await getSchemaStatus(db);
  } finally {
    await new Promise((resolve, reject) => {
      db.close(err => {
        if (err) reject(err);
        else resolve();
      });
    });
  }
}

async function assertAdditiveReadinessResources() {
  const healthyStatus = await inspectSchemaStatus();
  assert.strictEqual(healthyStatus.ready, true, 'fully initialized database should satisfy additive readiness resources');
  assert.deepStrictEqual(healthyStatus.missingResources, [], 'fully initialized database should not report additive readiness gaps');

  const counterTable = await dbGet(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
    ['auth_security_counters'],
  );
  assert.ok(counterTable?.sql, 'healthy database should contain auth_security_counters');
  await dbRun('DROP TABLE auth_security_counters');
  const missingTableStatus = await inspectSchemaStatus();
  assert.strictEqual(missingTableStatus.ready, false, 'missing additive readiness table should mark schema unready');
  assert.deepStrictEqual(
    missingTableStatus.missingResources,
    ['auth_security_counters'],
    'missing additive readiness table should be reported precisely',
  );

  await dbRun(counterTable.sql);
  const restoredTableStatus = await inspectSchemaStatus();
  assert.strictEqual(restoredTableStatus.ready, true, 'restoring the additive readiness table should restore schema readiness');
  assert.deepStrictEqual(restoredTableStatus.missingResources, [], 'restored additive readiness table should clear missing resources');

  await dbRun('ALTER TABLE users DROP COLUMN password_changed_at');
  const missingColumnStatus = await inspectSchemaStatus();
  assert.strictEqual(missingColumnStatus.ready, false, 'missing additive readiness column should mark schema unready');
  assert.deepStrictEqual(
    missingColumnStatus.missingResources,
    ['users.password_changed_at'],
    'missing additive readiness column should be reported precisely',
  );
}

function removeDbFiles() {
  for (const suffix of ['', '-wal', '-shm']) {
    fs.rmSync(`${DB_PATH}${suffix}`, { force: true });
  }
}

function startServer() {
  const child = spawn(process.execPath, ['server/app.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(PORT),
      NODE_ENV: 'test',
      JWT_SECRET,
      DEFIER_HMAC_SECRET: HMAC_SECRET,
      DEFIER_DB_PATH: DB_PATH,
      DEFIER_GIT_SHA: 'platform-test-sha'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', chunk => output += chunk.toString());
  child.stderr.on('data', chunk => output += chunk.toString());
  return { child, getOutput: () => output };
}

async function stopServer(server) {
  if (!server || server.child.killed || server.child.exitCode !== null) return;
  server.child.kill('SIGTERM');
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 2000);
    server.child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function waitForHealth(server) {
  const deadline = Date.now() + 10000;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await request('/health');
      if (res.status === 200 && res.payload?.status === 'ok') return;
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw lastError || new Error(`backend health check timed out\n${server.getOutput()}`);
}

async function main() {
  removeDbFiles();
  const server = startServer();
  try {
    await waitForHealth(server);

    const version = await request('/api/version');
    assert.strictEqual(version.status, 200, `/api/version should return 200: ${JSON.stringify(version.payload)}`);
    assert.strictEqual(version.payload?.status, 'ok', '/api/version should expose status=ok');
    assert.strictEqual(version.payload?.service, 'the-defier-backend', '/api/version should identify backend service');
    assert.match(version.payload?.appVersion || '', /^\d+\.\d+\.\d+$/, '/api/version should expose app package version');
    assert.match(version.payload?.serverVersion || '', /^\d+\.\d+\.\d+$/, '/api/version should expose server package version');
    assert.strictEqual(version.payload?.gitSha, 'platform-test-sha', '/api/version should prefer deployment git sha env');
    assert.match(version.payload?.packageLockDigest || '', /^[a-f0-9]{16,64}$/, '/api/version should expose root lockfile digest');
    assert.match(version.payload?.serverPackageLockDigest || '', /^[a-f0-9]{16,64}$/, '/api/version should expose server lockfile digest');
    assert.strictEqual(version.payload?.schema?.version, 12, '/api/version should expose schema version');
    assert.strictEqual(version.payload?.schema?.currentMigrationId, '0012_world_rift_campaign_directives', '/api/version should expose current migration id');
    assert.strictEqual(version.payload?.schema?.ready, true, '/api/version should verify required schema resources');
    assert.deepStrictEqual(version.payload?.schema?.missingResources, [], '/api/version should report no missing schema resources');
    assert.ok(Array.isArray(version.payload?.schema?.appliedMigrations), '/api/version should expose applied migration list');
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0001_startup_schema' && Number(item.appliedAt) > 0),
      '/api/version should include applied startup schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0002_progression_platform' && Number(item.appliedAt) > 0),
      '/api/version should include applied progression schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0003_verified_runs' && Number(item.appliedAt) > 0),
      '/api/version should include applied verified run schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0004_cloud_state_v2' && Number(item.appliedAt) > 0),
      '/api/version should include applied cloud state schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0005_season_ops_economy' && Number(item.appliedAt) > 0),
      '/api/version should include applied season ops schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0006_authoritative_runs_v2' && Number(item.appliedAt) > 0),
      '/api/version should include applied authoritative runs schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0007_authoritative_challenge_ladder' && Number(item.appliedAt) > 0),
      '/api/version should include applied authoritative challenge ladder schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0008_authoritative_world_rift' && Number(item.appliedAt) > 0),
      '/api/version should include applied authoritative world rift schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0009_account_social_coop' && Number(item.appliedAt) > 0),
      '/api/version should include applied account and social schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0010_relay_expedition' && Number(item.appliedAt) > 0),
      '/api/version should include applied relay expedition schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0011_authoritative_fate_chronicle' && Number(item.appliedAt) > 0),
      '/api/version should include applied authoritative fate chronicle schema migration'
    );
    assert.ok(
      version.payload.schema.appliedMigrations.some(item => item.id === '0012_world_rift_campaign_directives' && Number(item.appliedAt) > 0),
      '/api/version should include applied world-rift campaign directives schema migration'
    );
    const rootVersion = await request('/version');
    assert.strictEqual(rootVersion.status, 200, `/version should return 200: ${JSON.stringify(rootVersion.payload)}`);
    assert.deepStrictEqual(rootVersion.payload?.schema, version.payload.schema, '/version and /api/version should share schema payload');

    const requestId = 'platform-check-request-id';
    const health = await request('/api/health', { headers: { 'X-Request-Id': requestId } });
    assert.strictEqual(health.status, 200, `/api/health should return 200: ${JSON.stringify(health.payload)}`);
    assert.strictEqual(health.headers.get('x-request-id'), requestId, '/api/health should echo safe request id header');
    assert.strictEqual(health.payload?.status, 'ok', '/api/health should keep status=ok');
    assert.strictEqual(health.payload?.message, 'The Defier Backend is running', '/api/health should preserve existing health message');
    assert.strictEqual(health.payload?.checks?.database, 'ok', '/api/health should report database status');
    assert.strictEqual(health.payload?.checks?.schema, 'ok', '/api/health should report verified schema resources');
    assert.strictEqual(health.payload?.schema?.ready, true, '/api/health should expose schema readiness');
    assert.strictEqual(health.payload?.schema?.currentMigrationId, '0012_world_rift_campaign_directives', '/api/health should expose current schema migration');
    assert.strictEqual(health.payload?.version?.gitSha, 'platform-test-sha', '/api/health should include runtime version summary');
    const healthJson = JSON.stringify(health.payload);
    assert(!healthJson.includes(JWT_SECRET), '/api/health must not leak JWT secret');
    assert(!healthJson.includes(HMAC_SECRET), '/api/health must not leak HMAC secret');

    const migration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0001_startup_schema']);
    assert.strictEqual(migration?.id, '0001_startup_schema', 'schema_migrations should record startup schema migration');
    assert.strictEqual(Number(migration?.version), 1, 'schema_migrations should record schema version');
    assert.match(migration?.checksum || '', /^[a-f0-9]{16,64}$/, 'schema_migrations should record stable checksum');
    assert(Number(migration?.applied_at) > 0, 'schema_migrations should record applied timestamp');
    const migrationCount = await dbGet('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?', ['0001_startup_schema']);
    assert.strictEqual(Number(migrationCount?.count), 1, 'schema_migrations should keep one row per migration id');
    const progressionMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0002_progression_platform']);
    assert.strictEqual(progressionMigration?.id, '0002_progression_platform', 'schema_migrations should record progression migration');
    assert.strictEqual(Number(progressionMigration?.version), 2, 'progression migration should record schema version 2');
    assert.match(progressionMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'progression migration should record stable checksum');
    assert(Number(progressionMigration?.applied_at) > 0, 'progression migration should record applied timestamp');
    const verifiedRunMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0003_verified_runs']);
    assert.strictEqual(verifiedRunMigration?.id, '0003_verified_runs', 'schema_migrations should record verified run migration');
    assert.strictEqual(Number(verifiedRunMigration?.version), 3, 'verified run migration should record schema version 3');
    assert.match(verifiedRunMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'verified run migration should record stable checksum');
    assert(Number(verifiedRunMigration?.applied_at) > 0, 'verified run migration should record applied timestamp');
    const cloudStateMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0004_cloud_state_v2']);
    assert.strictEqual(cloudStateMigration?.id, '0004_cloud_state_v2', 'schema_migrations should record cloud state migration');
    assert.strictEqual(Number(cloudStateMigration?.version), 4, 'cloud state migration should record schema version 4');
    assert.match(cloudStateMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'cloud state migration should record stable checksum');
    assert(Number(cloudStateMigration?.applied_at) > 0, 'cloud state migration should record applied timestamp');
    const seasonOpsMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0005_season_ops_economy']);
    assert.strictEqual(seasonOpsMigration?.id, '0005_season_ops_economy', 'schema_migrations should record season ops migration');
    assert.strictEqual(Number(seasonOpsMigration?.version), 5, 'season ops migration should record schema version 5');
    assert.match(seasonOpsMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'season ops migration should record stable checksum');
    assert(Number(seasonOpsMigration?.applied_at) > 0, 'season ops migration should record applied timestamp');
    const authoritativeRunsMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0006_authoritative_runs_v2']);
    assert.strictEqual(authoritativeRunsMigration?.id, '0006_authoritative_runs_v2', 'schema_migrations should record authoritative runs migration');
    assert.strictEqual(Number(authoritativeRunsMigration?.version), 6, 'authoritative runs migration should record schema version 6');
    assert.match(authoritativeRunsMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'authoritative runs migration should record stable checksum');
    assert(Number(authoritativeRunsMigration?.applied_at) > 0, 'authoritative runs migration should record applied timestamp');
    const challengeLadderMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0007_authoritative_challenge_ladder']);
    assert.strictEqual(challengeLadderMigration?.id, '0007_authoritative_challenge_ladder', 'schema_migrations should record authoritative challenge ladder migration');
    assert.strictEqual(Number(challengeLadderMigration?.version), 7, 'authoritative challenge ladder migration should record schema version 7');
    assert.match(challengeLadderMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'authoritative challenge ladder migration should record stable checksum');
    assert(Number(challengeLadderMigration?.applied_at) > 0, 'authoritative challenge ladder migration should record applied timestamp');
    const worldRiftMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0008_authoritative_world_rift']);
    assert.strictEqual(worldRiftMigration?.id, '0008_authoritative_world_rift', 'schema_migrations should record authoritative world rift migration');
    assert.strictEqual(Number(worldRiftMigration?.version), 8, 'authoritative world rift migration should record schema version 8');
    assert.match(worldRiftMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'authoritative world rift migration should record stable checksum');
    assert(Number(worldRiftMigration?.applied_at) > 0, 'authoritative world rift migration should record applied timestamp');
    const accountSocialMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0009_account_social_coop']);
    assert.strictEqual(accountSocialMigration?.id, '0009_account_social_coop', 'schema_migrations should record account and social migration');
    assert.strictEqual(Number(accountSocialMigration?.version), 9, 'account and social migration should record schema version 9');
    assert.match(accountSocialMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'account and social migration should record stable checksum');
    assert(Number(accountSocialMigration?.applied_at) > 0, 'account and social migration should record applied timestamp');
    const relayExpeditionMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0010_relay_expedition']);
    assert.strictEqual(relayExpeditionMigration?.id, '0010_relay_expedition', 'schema_migrations should record relay expedition migration');
    assert.strictEqual(Number(relayExpeditionMigration?.version), 10, 'relay expedition migration should record schema version 10');
    assert.match(relayExpeditionMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'relay expedition migration should record stable checksum');
    assert(Number(relayExpeditionMigration?.applied_at) > 0, 'relay expedition migration should record applied timestamp');
    const fateChronicleMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0011_authoritative_fate_chronicle']);
    assert.strictEqual(fateChronicleMigration?.id, '0011_authoritative_fate_chronicle', 'schema_migrations should record authoritative fate chronicle migration');
    assert.strictEqual(Number(fateChronicleMigration?.version), 11, 'authoritative fate chronicle migration should record schema version 11');
    assert.match(fateChronicleMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'authoritative fate chronicle migration should record stable checksum');
    assert(Number(fateChronicleMigration?.applied_at) > 0, 'authoritative fate chronicle migration should record applied timestamp');
    const directiveMigration = await dbGet('SELECT id, version, checksum, applied_at FROM schema_migrations WHERE id = ?', ['0012_world_rift_campaign_directives']);
    assert.strictEqual(directiveMigration?.id, '0012_world_rift_campaign_directives', 'schema_migrations should record world-rift campaign directives migration');
    assert.strictEqual(Number(directiveMigration?.version), 12, 'world-rift campaign directives migration should record schema version 12');
    assert.match(directiveMigration?.checksum || '', /^[a-f0-9]{16,64}$/, 'world-rift campaign directives migration should record stable checksum');
    assert(Number(directiveMigration?.applied_at) > 0, 'world-rift campaign directives migration should record applied timestamp');

    await stopServer(server);
    await assertAdditiveReadinessResources();

    console.log('Backend platform checks passed.');
  } catch (error) {
    error.message = `${error.message}\nServer output:\n${server.getOutput()}`;
    throw error;
  } finally {
    await stopServer(server);
    removeDbFiles();
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
