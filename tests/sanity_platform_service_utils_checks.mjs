import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  cloneData,
  findCandidateValue,
  normalizeFailure,
  normalizeUserId,
  readPath,
  sanitizeSnapshotEnvelope
} from '../js/services/platform-service-utils.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');

assert.equal(cloneData(undefined), undefined);
assert.equal(cloneData(null), null);
assert.equal(cloneData(17), 17);
assert.equal(cloneData(17n), 17n, 'non-JSON primitives should survive the fallback path');

const cloneSource = {
  nested: {
    items: [{ id: 'first' }]
  }
};
const cloned = cloneData(cloneSource);
assert.deepEqual(cloned, cloneSource);
assert.notEqual(cloned, cloneSource);
assert.notEqual(cloned.nested, cloneSource.nested);
assert.notEqual(cloned.nested.items, cloneSource.nested.items);
assert.notEqual(cloned.nested.items[0], cloneSource.nested.items[0]);

const cyclicObject = { id: 'cyclic-object' };
cyclicObject.self = cyclicObject;
const cyclicObjectClone = cloneData(cyclicObject);
assert.notEqual(cyclicObjectClone, cyclicObject);
assert.equal(cyclicObjectClone.self, cyclicObject, 'object fallback should remain a shallow spread');

const cyclicArray = [];
cyclicArray.push(cyclicArray);
const cyclicArrayClone = cloneData(cyclicArray);
assert.notEqual(cyclicArrayClone, cyclicArray);
assert.equal(cyclicArrayClone[0], cyclicArray, 'array fallback should remain a shallow slice');

assert.equal(normalizeUserId(null), '');
assert.equal(normalizeUserId({}), '');
assert.equal(
  normalizeUserId({
    objectId: '  object-id  ',
    id: 'id',
    userId: 'user-id',
    username: 'username'
  }),
  'object-id'
);
assert.equal(normalizeUserId({ objectId: '', id: '  id  ', userId: 'user-id' }), 'id');
assert.equal(normalizeUserId({ objectId: 0, id: 0, userId: 42, username: 'username' }), '42');
assert.equal(normalizeUserId({ username: '  username  ' }), 'username');

assert.deepEqual(
  normalizeFailure(undefined, 'fallback'),
  { success: false, message: 'fallback' }
);
assert.deepEqual(
  normalizeFailure({ message: '', reason: '' }, 'fallback'),
  { success: false, message: 'fallback' },
  'falsy message and reason values should keep the existing fallback behavior'
);
assert.deepEqual(
  normalizeFailure({ message: 'request failed', reason: 'timeout' }, 'fallback'),
  { success: false, message: 'request failed', reason: 'timeout' }
);
const failureWithoutServiceDefault = normalizeFailure();
assert.equal(failureWithoutServiceDefault.success, false);
assert.equal(failureWithoutServiceDefault.message, undefined);
assert.equal(
  Object.prototype.hasOwnProperty.call(failureWithoutServiceDefault, 'message'),
  true,
  'the shared helper should leave service-specific defaults to local wrappers'
);

const envelope = {
  success: false,
  message: 'request failed',
  reason: 'timeout',
  error: { code: 'E_TIMEOUT' },
  suppressed: true,
  current: {
    rotationId: 'rotation-1',
    message: 'nested message must remain'
  },
  zero: 0
};
const sanitizedEnvelope = sanitizeSnapshotEnvelope(envelope);
assert.deepEqual(sanitizedEnvelope, {
  current: {
    rotationId: 'rotation-1',
    message: 'nested message must remain'
  },
  zero: 0
});
assert.notEqual(sanitizedEnvelope, envelope);
assert.notEqual(sanitizedEnvelope.current, envelope.current);
assert.equal(envelope.success, false, 'snapshot sanitation must not mutate the response envelope');
assert.equal(sanitizeSnapshotEnvelope(null), null);
assert.equal(sanitizeSnapshotEnvelope('snapshot'), null);
assert.equal(sanitizeSnapshotEnvelope([]), null);

const pathSource = {
  branch: {
    leaf: 0,
    presentUndefined: undefined
  },
  list: [false]
};
assert.deepEqual(readPath(pathSource, ['branch', 'leaf']), { found: true, value: 0 });
assert.deepEqual(
  readPath(pathSource, ['branch', 'presentUndefined']),
  { found: true, value: undefined },
  'an own property with undefined value should still count as found'
);
assert.deepEqual(readPath(pathSource, ['list', 0]), { found: true, value: false });
assert.deepEqual(readPath(pathSource, ['branch', 'missing']), { found: false, value: undefined });
assert.deepEqual(readPath({ branch: null }, ['branch', 'leaf']), { found: false, value: undefined });
assert.deepEqual(readPath(null), { found: true, value: null });
assert.deepEqual(readPath(undefined), { found: true, value: undefined });

const inheritedSource = Object.create({ inherited: 'not-owned' });
assert.deepEqual(readPath(inheritedSource, ['inherited']), { found: false, value: undefined });

const candidateSource = {
  first: undefined,
  second: {
    nested: {
      value: 7
    }
  }
};
assert.deepEqual(
  findCandidateValue(candidateSource, [['missing'], ['first'], ['second']]),
  { found: true, value: undefined },
  'candidate lookup should stop at the first owned path even when its value is undefined'
);
const candidate = findCandidateValue(candidateSource, [['missing'], ['second']]);
assert.deepEqual(candidate, {
  found: true,
  value: {
    nested: {
      value: 7
    }
  }
});
assert.notEqual(candidate.value, candidateSource.second);
assert.notEqual(candidate.value.nested, candidateSource.second.nested);
assert.deepEqual(findCandidateValue(candidateSource), { found: false, value: undefined });

const wholeCandidate = findCandidateValue(candidateSource, [[]]);
assert.equal(wholeCandidate.found, true);
assert.deepEqual(wholeCandidate.value, {
  second: {
    nested: {
      value: 7
    }
  }
});
assert.equal(
  Object.prototype.hasOwnProperty.call(wholeCandidate.value, 'first'),
  false,
  'candidate cloning should retain the existing JSON behavior for undefined properties'
);
assert.notEqual(wholeCandidate.value, candidateSource);

const utilitySource = read('js/services/platform-service-utils.js');
const helperNames = [
  'cloneData',
  'normalizeUserId',
  'normalizeFailure',
  'sanitizeSnapshotEnvelope',
  'readPath',
  'findCandidateValue'
];
for (const helperName of helperNames) {
  assert.match(
    utilitySource,
    new RegExp(`export function ${helperName}\\s*\\(`),
    `shared service utilities should export ${helperName}`
  );
}

const serviceConfigs = [
  {
    path: 'js/services/challenge-ladder-service.js',
    fallbackMessage: '众生试炼请求失败'
  },
  {
    path: 'js/services/world-rift-service.js',
    fallbackMessage: '世界裂隙请求失败'
  },
  {
    path: 'js/services/relay-expedition-service.js',
    fallbackMessage: '同道远征请求失败'
  },
  {
    path: 'js/services/fate-chronicle-service.js',
    fallbackMessage: '命途长卷请求失败'
  }
];
const locallyForbiddenHelpers = [
  'cloneData',
  'normalizeUserId',
  'sanitizeSnapshotEnvelope',
  'readPath',
  'findCandidateValue'
];

for (const config of serviceConfigs) {
  const source = read(config.path);
  const sharedImport = source.match(
    /import\s*\{([\s\S]*?)\}\s*from\s*["']\.\/platform-service-utils\.js["'];/
  );
  assert.ok(sharedImport, `${config.path} should import the shared service helpers`);
  for (const importedName of [
    'cloneData',
    'findCandidateValue',
    'normalizeFailure as normalizePlatformFailure',
    'normalizeUserId',
    'sanitizeSnapshotEnvelope'
  ]) {
    assert.ok(
      sharedImport[1].includes(importedName),
      `${config.path} should import ${importedName}`
    );
  }
  for (const helperName of locallyForbiddenHelpers) {
    assert.doesNotMatch(
      source,
      new RegExp(`function\\s+${helperName}\\s*\\(`),
      `${config.path} should not restore a local ${helperName} implementation`
    );
  }
  assert.match(
    source,
    new RegExp(
      `function normalizeFailure\\(result = \\{\\}, fallbackMessage = ["']${config.fallbackMessage}["']\\)`
    ),
    `${config.path} should preserve its player-facing failure default`
  );
  assert.equal(
    (source.match(/function\s+normalizeFailure\s*\(/g) || []).length,
    1,
    `${config.path} should keep exactly one service-specific failure wrapper`
  );
  assert.match(
    source,
    /return normalizePlatformFailure\(result, fallbackMessage\);/,
    `${config.path} should delegate failure normalization to the shared implementation`
  );
  assert.doesNotMatch(
    source,
    /message:\s*result\s*&&\s*result\.message\s*\?/,
    `${config.path} should not duplicate the shared failure body`
  );
}

console.log('Platform service utility checks passed.');
