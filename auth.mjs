import crypto from 'node:crypto';

const COOKIE = 'ng_session';
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  const [kind, salt, hash] = String(stored || '').split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const next = crypto.scryptSync(password, salt, 32);
  const prev = Buffer.from(hash, 'hex');
  return prev.length === next.length && crypto.timingSafeEqual(prev, next);
}

export function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function sessionExpiry() {
  return Date.now() + SESSION_MS;
}

export function readCookie(req, name = COOKIE) {
  const raw = req.headers.cookie || '';
  const parts = raw.split(';');
  for (const part of parts) {
    const cut = part.indexOf('=');
    if (cut < 0) continue;
    const key = part.slice(0, cut).trim();
    if (key === name) return decodeURIComponent(part.slice(cut + 1).trim());
  }
  return '';
}

export function sessionCookie(token) {
  const maxAge = Math.floor(SESSION_MS / 1000);
  return `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}

export function clearSessionCookie() {
  return `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

export function publicUser(user) {
  if (!user) return null;
  const login = user.login || '';
  const name = String(user.name || login).trim() || login;
  return { id: user.id, login, name, admin: !!user.is_admin || !!user.admin };
}

export function validName(value) {
  const name = String(value || '').trim();
  return name.length >= 2 && name.length <= 40;
}

export function normalizeLogin(value) {
  return String(value || '').trim().toLowerCase();
}

export function validLogin(value) {
  return /^[\p{L}\p{N}._-]{2,40}$/u.test(normalizeLogin(value));
}

export function validPassword(value) {
  return String(value || '').length >= 8 && String(value || '').length <= 72;
}
