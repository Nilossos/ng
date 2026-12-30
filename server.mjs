import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clearSessionCookie,
  hashPassword,
  hashToken,
  newToken,
  publicUser,
  readCookie,
  sessionCookie,
  sessionExpiry,
  normalizeLogin,
  validLogin,
  validName,
  validPassword,
  verifyPassword,
} from './auth.mjs';
import { downloadDriveFile, driveStatus, syncDrive } from './drive.mjs';
import { openStore } from './store.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const library = await openStore(root);
const portFromEnv = process.env.PORT;
const port = Number(portFromEnv || 8787);
const host = process.env.HOST || (portFromEnv ? '0.0.0.0' : '127.0.0.1');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

function sendJson(res, status, data, headers = {}) {
  send(res, status, JSON.stringify(data), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
}

async function currentUser(req) {
  const token = readCookie(req);
  if (!token) return null;
  return library.findSession(hashToken(token));
}

async function startSession(res, user) {
  const token = newToken();
  await library.createSession({
    id: `sess-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt: sessionExpiry(),
  });
  return { user: publicUser(user), cookie: sessionCookie(token) };
}

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const VIDEO_MIMES = new Set(['video/mp4', 'video/webm']);
const IMAGE_LIMIT = 8_000_000;
const VIDEO_LIMIT = 40_000_000;

function photoBuffer(photo) {
  if (!photo?.image_data) return null;
  return Buffer.isBuffer(photo.image_data) ? photo.image_data : Buffer.from(photo.image_data);
}

function mediaLimit(mime) {
  if (IMAGE_MIMES.has(mime)) return IMAGE_LIMIT;
  if (VIDEO_MIMES.has(mime)) return VIDEO_LIMIT;
  return 0;
}

function sendMedia(req, res, buf, type) {
  const size = buf.length;
  const range = String(req.headers.range || '');
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  const headers = {
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };
  if (!match) {
    send(res, 200, buf, { ...headers, 'Content-Length': size });
    return;
  }
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    send(res, 416, 'Некорректный диапазон', { 'Content-Range': `bytes */${size}` });
    return;
  }
  const chunk = buf.subarray(start, Math.min(end, size - 1) + 1);
  res.writeHead(206, {
    ...headers,
    'Content-Range': `bytes ${start}-${start + chunk.length - 1}/${size}`,
    'Content-Length': chunk.length,
  });
  res.end(chunk);
}

function safeJoin(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const clean = path.normalize(decoded).replace(/^([/\\])+/, '');
  const full = path.join(root, clean);
  if (!full.startsWith(root)) return null;
  return full;
}

function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readBody(req) {
  return readRawBody(req, 20_000_000).then((buf) => buf.toString('utf8'));
}

function validLibrary(data) {
  return data && typeof data === 'object' && data.greeting && Array.isArray(data.themes);
}

function validDrawing(data) {
  if (!data || typeof data !== 'object') return false;
  const cols = Number(data.cols);
  const rows = Number(data.rows);
  if (!Number.isInteger(cols) || !Number.isInteger(rows)) return false;
  if (cols < 1 || cols > 80 || rows < 1 || rows > 60) return false;
  if (!Array.isArray(data.strokes) || data.strokes.length > 12000) return false;
  const max = cols * rows;
  const duration = Number(data.duration);
  if (!Number.isFinite(duration) || duration < 0 || duration > 120000) return false;
  return data.strokes.every((stroke) => (
    stroke
    && Number.isFinite(stroke.t)
    && Number.isInteger(stroke.i)
    && stroke.i >= 0
    && stroke.i < max
    && stroke.t >= 0
    && stroke.t <= duration + 50
  ));
}

function cropDrawing(data) {
  const cols = Number(data.cols);
  const strokes = Array.isArray(data.strokes) ? data.strokes : [];
  if (!strokes.length) {
    return { cols: 1, rows: 1, cell: 20, gap: 2, duration: 0, strokes: [] };
  }
  let minC = cols;
  let minR = Number(data.rows);
  let maxC = 0;
  let maxR = 0;
  strokes.forEach((stroke) => {
    const col = stroke.i % cols;
    const row = Math.floor(stroke.i / cols);
    minC = Math.min(minC, col);
    maxC = Math.max(maxC, col);
    minR = Math.min(minR, row);
    maxR = Math.max(maxR, row);
  });
  const nextCols = maxC - minC + 1;
  return {
    id: data.id || `draw-${Date.now()}`,
    cols: nextCols,
    rows: maxR - minR + 1,
    cell: 20,
    gap: 2,
    duration: Number(data.duration) || 0,
    strokes: strokes.map((stroke) => {
      const col = stroke.i % cols;
      const row = Math.floor(stroke.i / cols);
      return { t: Math.round(stroke.t), i: (row - minR) * nextCols + (col - minC) };
    }),
  };
}

function normalizeGallery(raw) {
  if (raw && Array.isArray(raw.drawings)) {
    return {
      drawings: raw.drawings.filter(validDrawing).map(cropDrawing).slice(-30),
    };
  }
  if (validDrawing(raw) && raw.strokes.length) {
    return { drawings: [cropDrawing(raw)] };
  }
  return { drawings: [] };
}

async function readGallery() {
  try {
    const gallery = normalizeGallery(await library.readGallery());
    let changed = false;
    gallery.drawings.forEach((drawing, index) => {
      if (!drawing.id) {
        drawing.id = `draw-${Date.now()}-${index}`;
        changed = true;
      }
    });
    if (changed) await library.writeGallery(gallery);
    return gallery;
  } catch {
    return { drawings: [] };
  }
}

function publicApi(url) {
  return url.startsWith('/api/login') || url.startsWith('/api/logout') || url.startsWith('/api/me');
}

function publicAsset(urlPath) {
  const clean = decodeURIComponent(String(urlPath || '/').split('?')[0]);
  if (clean === '/' || clean === '/index.html') return true;
  return ['/css/', '/js/', '/vendor/', '/lottie/'].some((prefix) => clean.startsWith(prefix));
}

function privateAsset(urlPath) {
  return decodeURIComponent(String(urlPath || '').split('?')[0]).startsWith('/media/');
}

const server = http.createServer(async (req, res) => {
  const url = req.url || '/';
  const user = await currentUser(req);

  if (url.startsWith('/api/') && !publicApi(url) && !user) {
    return send(res, 401, 'Нужно войти');
  }

  if (url.startsWith('/api/me')) {
    if (req.method !== 'GET') return send(res, 405, 'Метод не поддерживается');
    if (!user) return send(res, 401, 'Нужно войти');
    sendJson(res, 200, { user: publicUser(user) });
    return;
  }

  if (url.startsWith('/api/login')) {
    if (req.method !== 'POST') return send(res, 405, 'Метод не поддерживается');
    try {
      const data = JSON.parse(await readBody(req));
      const login = normalizeLogin(data.login);
      const password = String(data.password || '');
      const user = await library.findUserByLogin(login);
      if (!user || !verifyPassword(password, user.password_hash)) {
        return send(res, 401, 'Неверный логин или пароль');
      }
      const session = await startSession(res, user);
      return sendJson(res, 200, { user: session.user }, { 'Set-Cookie': session.cookie });
    } catch {
      return send(res, 400, 'Не удалось войти');
    }
  }

  if (url.startsWith('/api/users')) {
    const user = await currentUser(req);
    if (!user || !user.is_admin) return send(res, 403, 'Аккаунты создаёт только админ');
    if (req.method === 'GET') {
      const users = await library.listUsers();
      return sendJson(res, 200, {
        users: users.map((item) => ({ id: item.id, login: item.login, name: item.name || item.login, admin: !!item.is_admin })),
      });
    }
    if (req.method !== 'POST') return send(res, 405, 'Метод не поддерживается');
    try {
      const data = JSON.parse(await readBody(req));
      const login = normalizeLogin(data.login);
      const name = String(data.name || '').trim();
      const password = String(data.password || '');
      if (!validName(name) || !validLogin(login) || !validPassword(password)) {
        return send(res, 400, 'Проверьте имя, логин и пароль');
      }
      if (await library.findUserByLogin(login)) return send(res, 409, 'Такой логин уже есть');
      const created = await library.createUser({
        id: `user-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        login,
        name,
        passwordHash: hashPassword(password),
        admin: false,
      });
      return sendJson(res, 200, { user: publicUser(created) });
    } catch {
      return send(res, 400, 'Не удалось создать аккаунт');
    }
  }

  if (url.startsWith('/api/logout')) {
    if (req.method !== 'POST') return send(res, 405, 'Метод не поддерживается');
    const token = readCookie(req);
    if (token) await library.deleteSession(hashToken(token));
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
    return;
  }

  if (url.startsWith('/api/comments')) {
    if (req.method !== 'POST') return send(res, 405, 'Метод не поддерживается');
    const user = await currentUser(req);
    if (!user) return send(res, 401, 'Нужно войти');
    try {
      const data = JSON.parse(await readBody(req));
      const photoId = String(data.photoId || '');
      const text = String(data.text || '').trim();
      if (!photoId || !text || text.length > 500) return send(res, 400, 'Напишите комментарий');
      const photo = await library.photoById(photoId);
      if (!photo) return send(res, 404, 'Снимок не найден');
      await library.addComment({ photoId, userId: user.id, author: user.name, text });
      sendJson(res, 200, { ok: true, comment: { author: user.name, text, userId: user.id } });
    } catch {
      send(res, 400, 'Не удалось сохранить комментарий');
    }
    return;
  }

  if (url.startsWith('/api/albums')) {
    const user = await currentUser(req);
    if (!user) return send(res, 401, 'Нужно войти');
    try {
      if (req.method === 'POST' && (url === '/api/albums' || url.startsWith('/api/albums?'))) {
        const data = JSON.parse(await readBody(req));
        const title = String(data.title || '').trim();
        const caption = String(data.caption || '').trim();
        if (title.length < 2 || title.length > 80) return send(res, 400, 'Укажите название альбома');
        const id = `album-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        await library.createAlbum({
          id,
          title,
          caption: caption || title,
          ownerId: user.id,
          ownerName: user.name,
        });
        sendJson(res, 200, { ok: true, id });
        return;
      }
      const photoMatch = url.match(/^\/api\/albums\/([^/?]+)\/photos/);
      if (req.method === 'POST' && photoMatch) {
        const albumId = decodeURIComponent(photoMatch[1]);
        const album = await library.albumById(albumId);
        if (!album) return send(res, 404, 'Альбом не найден');
        if (album.owner_id !== user.id) return send(res, 403, 'Это чужой альбом');
        const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        let mime = contentType;
        let imageData;
        let caption = '';
        if (IMAGE_MIMES.has(contentType) || VIDEO_MIMES.has(contentType)) {
          const limit = mediaLimit(contentType);
          imageData = await readRawBody(req, limit);
          caption = decodeURIComponent(String(req.headers['x-caption'] || '')).trim();
        } else {
          const data = JSON.parse(await readBody(req));
          mime = String(data.mime || '');
          imageData = Buffer.from(String(data.data || ''), 'base64');
          caption = String(data.caption || '').trim();
        }
        const limit = mediaLimit(mime);
        if (!limit) return send(res, 400, 'Нужны фото JPEG, PNG, WEBP, GIF или видео MP4, WEBM');
        if (!imageData.length || imageData.length > limit) {
          return send(res, 400, VIDEO_MIMES.has(mime) ? 'Видео слишком большое' : 'Снимок слишком большой');
        }
        const photoId = `photo-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        await library.addAlbumPhoto({
          id: photoId,
          albumId,
          mime,
          caption: caption || album.title,
          imageData,
        });
        sendJson(res, 200, { ok: true, id: photoId });
        return;
      }
      send(res, 405, 'Метод не поддерживается');
    } catch {
      send(res, 400, 'Не удалось сохранить альбом');
    }
    return;
  }

  if (url.startsWith('/api/library')) {
    if (req.method === 'GET') {
      try {
        send(res, 200, JSON.stringify(await library.readLibrary()), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      } catch {
        send(res, 500, 'Не удалось прочитать библиотеку');
      }
      return;
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      try {
        const raw = await readBody(req);
        const data = JSON.parse(raw);
        if (!validLibrary(data)) return send(res, 400, 'Неверная структура JSON');
        const current = await library.readLibrary();
        const mine = current.themes.find((theme) => theme.id === 'mine');
        if (mine && !data.themes.some((theme) => theme.id === 'mine')) data.themes.push(mine);
        await library.writeLibrary(data);
        send(res, 200, JSON.stringify({ ok: true }), { 'Content-Type': 'application/json; charset=utf-8' });
      } catch {
        send(res, 400, 'Не удалось сохранить библиотеку');
      }
      return;
    }
    send(res, 405, 'Метод не поддерживается');
    return;
  }

  if (url.startsWith('/api/photo/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      send(res, 405, 'Метод не поддерживается');
      return;
    }
    try {
      const id = decodeURIComponent(url.slice('/api/photo/'.length).split('?')[0]);
      const photo = await library.photoById(id);
      if (!photo) return send(res, 404, 'Снимок не найден');
      const stored = photoBuffer(photo);
      if (stored) {
        sendMedia(req, res, stored, photo.mime || 'application/octet-stream');
        return;
      }
      if (photo.drive_file_id) {
        const file = await downloadDriveFile(root, photo.drive_file_id);
        sendMedia(req, res, file.buf, photo.mime || file.mime || 'application/octet-stream');
        return;
      }
      const local = photo.local_src ? safeJoin(`/${photo.local_src}`) : null;
      if (!local || !fs.existsSync(local)) return send(res, 404, 'Файл снимка не найден');
      const buf = fs.readFileSync(local);
      const type = types[path.extname(local).toLowerCase()] || 'application/octet-stream';
      sendMedia(req, res, buf, type);
    } catch {
      send(res, 502, 'Не удалось получить снимок');
    }
    return;
  }

  if (url.startsWith('/api/drive')) {
    if (req.method === 'GET') {
      send(res, 200, JSON.stringify(driveStatus(root)), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return;
    }
    if (req.method === 'POST') {
      try {
        const result = await syncDrive(root, library);
        send(res, result.ok ? 200 : 409, JSON.stringify(result), { 'Content-Type': 'application/json; charset=utf-8' });
      } catch (err) {
        send(res, 502, JSON.stringify({ ok: false, error: err.message }), { 'Content-Type': 'application/json; charset=utf-8' });
      }
      return;
    }
    send(res, 405, 'Метод не поддерживается');
    return;
  }

  if (url.startsWith('/api/drawing')) {
    if (req.method === 'GET') {
      const gallery = await readGallery();
      send(res, 200, JSON.stringify(gallery), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return;
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      try {
        const raw = await readBody(req);
        const data = JSON.parse(raw);
        if (!validDrawing(data) || !data.strokes.length) return send(res, 400, 'Неверная структура рисунка');
        const gallery = await readGallery();
        gallery.drawings.push(cropDrawing(data));
        gallery.drawings = gallery.drawings.slice(-30);
        await library.writeGallery(gallery);
        send(res, 200, JSON.stringify({ ok: true, drawings: gallery.drawings }), { 'Content-Type': 'application/json; charset=utf-8' });
      } catch {
        send(res, 400, 'Не удалось сохранить рисунок');
      }
      return;
    }
    if (req.method === 'DELETE') {
      try {
        const id = new URL(req.url, 'http://127.0.0.1').searchParams.get('id');
        if (!id) return send(res, 400, 'Нужен идентификатор рисунка');
        const gallery = await readGallery();
        const next = gallery.drawings.filter((drawing) => drawing.id !== id);
        if (next.length === gallery.drawings.length) return send(res, 404, 'Рисунок не найден');
        gallery.drawings = next;
        await library.writeGallery(gallery);
        send(res, 200, JSON.stringify({ ok: true, drawings: gallery.drawings }), { 'Content-Type': 'application/json; charset=utf-8' });
      } catch {
        send(res, 400, 'Не удалось удалить рисунок');
      }
      return;
    }
    send(res, 405, 'Метод не поддерживается');
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, 'Метод не поддерживается');
    return;
  }

  if (!publicAsset(url) && !(user && privateAsset(url))) {
    return send(res, user ? 404 : 401, user ? 'Не найдено' : 'Нужно войти');
  }

  let filePath = safeJoin(url === '/' ? '/index.html' : url);
  if (!filePath) return send(res, 400, 'Некорректный путь');
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  fs.readFile(filePath, (err, buf) => {
    if (err) return send(res, 404, 'Не найдено');
    const type = types[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    send(res, 200, buf, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  });
});

async function ensureAdmin() {
  if (await library.findAdmin()) return;
  const login = normalizeLogin(process.env.ADMIN_LOGIN || 'admin');
  const password = String(process.env.ADMIN_PASSWORD || 'admin1234');
  if (!validLogin(login) || !validPassword(password)) {
    console.error('Админ: задайте ADMIN_LOGIN и ADMIN_PASSWORD');
    return;
  }
  await library.createUser({
    id: 'user-admin',
    login,
    name: String(process.env.ADMIN_NAME || 'Админ').trim() || 'Админ',
    passwordHash: hashPassword(password),
    admin: true,
  });
  console.log(`Админ: ${login}`);
}

server.listen(port, host, async () => {
  console.log(`Библиотека воспоминаний: http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${port}`);
  try {
    await ensureAdmin();
  } catch (err) {
    console.error('Админ:', err.message);
  }
  if (driveStatus(root).ready) {
    try {
      const result = await syncDrive(root, library);
      console.log(`Google Диск: ${result.photos || 0} снимков`);
    } catch (err) {
      console.error('Google Диск:', err.message);
    }
  }
});
