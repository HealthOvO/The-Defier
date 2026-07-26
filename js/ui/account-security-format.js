const SECURITY_EVENT_LABELS = Object.freeze({
  register: '注册账号',
  login_failed: '登录失败',
  login_success: '登录成功',
  password_changed: '修改密语',
  session_revoked: '撤销设备',
  legacy_logout: '退出旧版会话',
  logout: '退出当前设备',
  logout_all: '退出所有设备'
});

export function formatSecurityTime(value, fallback = '') {
  if (value === null || value === undefined || value === '') return fallback;
  const raw = String(value).trim();
  let timestamp = Number(raw);
  if (Number.isFinite(timestamp)) {
    if (timestamp <= 0) return fallback;
    if (timestamp < 1e12) timestamp *= 1000;
  } else {
    timestamp = Date.parse(raw);
  }
  if (!Number.isFinite(timestamp)) return fallback;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  });
}

export function getSecurityEventLabel(event) {
  const explicitLabel = String(event?.label || '').trim();
  if (explicitLabel) return explicitLabel;
  const eventType = String(event?.eventType || event?.type || '').trim();
  return SECURITY_EVENT_LABELS[eventType] || '安全操作';
}
