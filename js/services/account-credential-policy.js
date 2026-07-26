export const REGISTRATION_POLICY = Object.freeze({
  usernameMinCharacters: 3,
  usernameMaxCharacters: 24,
  passwordMinBytes: 8,
  passwordMaxBytes: 72,
  passwordMinCategories: 2
});

const USERNAME_ALLOWED_PATTERN = /^[\p{L}\p{N}_-]+$/u;

function normalizeUsername(value) {
  return String(value || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase();
}

function utf8ByteLength(value) {
  const text = String(value || '');
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return (encodeURIComponent(text).match(/%[0-9A-F]{2}|./gi) || []).length;
}

export function validateRegistrationCredentials(username, password) {
  const displayUsername = String(username || '').normalize('NFKC').trim();
  const normalizedUsername = normalizeUsername(displayUsername);
  const usernameLength = [...normalizedUsername].length;
  if (!displayUsername) {
    return {
      ok: false,
      field: 'username',
      reason: 'empty_username',
      message: '请输入道号'
    };
  }
  if (usernameLength < REGISTRATION_POLICY.usernameMinCharacters
    || usernameLength > REGISTRATION_POLICY.usernameMaxCharacters) {
    return {
      ok: false,
      field: 'username',
      reason: 'invalid_username_length',
      message: '新道号需为 3-24 个字符'
    };
  }
  if (!USERNAME_ALLOWED_PATTERN.test(displayUsername)) {
    return {
      ok: false,
      field: 'username',
      reason: 'invalid_username_characters',
      message: '新道号仅支持字母、数字、下划线和连字符'
    };
  }

  const passwordText = String(password || '');
  const byteLength = utf8ByteLength(passwordText);
  if (byteLength < REGISTRATION_POLICY.passwordMinBytes
    || byteLength > REGISTRATION_POLICY.passwordMaxBytes) {
    return {
      ok: false,
      field: 'password',
      reason: 'invalid_password_length',
      message: '新密语需为 8-72 字节；123456 不能用于新注册',
      byteLength
    };
  }
  const hasLetter = /\p{L}/u.test(passwordText);
  const hasDigit = /\p{N}/u.test(passwordText);
  const hasSymbol = /[^\p{L}\p{N}]/u.test(passwordText);
  const categoryCount = [hasLetter, hasDigit, hasSymbol].filter(Boolean).length;
  if (categoryCount < REGISTRATION_POLICY.passwordMinCategories) {
    return {
      ok: false,
      field: 'password',
      reason: 'invalid_password_categories',
      message: '新密语至少包含两类字符：字母、数字、符号',
      byteLength,
      categoryCount
    };
  }
  if (normalizedUsername && normalizeUsername(passwordText) === normalizedUsername) {
    return {
      ok: false,
      field: 'password',
      reason: 'password_matches_username',
      message: '新密语不能与道号相同',
      byteLength,
      categoryCount
    };
  }
  const passwordCharacters = [...passwordText];
  if (passwordCharacters.length > 0
    && passwordCharacters.every(character => character === passwordCharacters[0])) {
    return {
      ok: false,
      field: 'password',
      reason: 'repeated_password_character',
      message: '新密语不能由同一字符重复组成',
      byteLength,
      categoryCount
    };
  }
  return {
    ok: true,
    displayUsername,
    normalizedUsername,
    byteLength,
    categoryCount
  };
}
