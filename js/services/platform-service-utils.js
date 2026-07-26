export function cloneData(value) {
  if (value === undefined || value === null) return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (error) {
    if (Array.isArray(value)) return value.slice();
    if (typeof value === 'object') return { ...value };
    return value;
  }
}

export function normalizeUserId(user) {
  return String(user && (user.objectId || user.id || user.userId || user.username) || '').trim();
}

export function normalizeFailure(result = {}, fallbackMessage) {
  const failure = {
    success: false,
    message: result && result.message ? result.message : fallbackMessage
  };
  if (result && result.reason) failure.reason = result.reason;
  return failure;
}

export function sanitizeSnapshotEnvelope(result) {
  const snapshot = cloneData(result);
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  delete snapshot.success;
  delete snapshot.message;
  delete snapshot.reason;
  delete snapshot.error;
  delete snapshot.suppressed;
  return snapshot;
}

export function readPath(source, path = []) {
  let cursor = source;
  for (const key of path) {
    if (!cursor || typeof cursor !== 'object' || !Object.prototype.hasOwnProperty.call(cursor, key)) {
      return { found: false, value: undefined };
    }
    cursor = cursor[key];
  }
  return { found: true, value: cursor };
}

export function findCandidateValue(result, paths = []) {
  for (const path of paths) {
    const resolved = readPath(result, path);
    if (resolved.found) {
      return {
        found: true,
        value: cloneData(resolved.value)
      };
    }
  }
  return { found: false, value: undefined };
}
