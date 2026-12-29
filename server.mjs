import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openLibraryDb } from './db.mjs';
import { downloadDriveFile, driveStatus, syncDrive } from './drive.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const drawingFile = path.join(root, 'data', 'drawing.json');
const library = openLibraryDb(root);
const port = Number(process.env.PORT || 8787);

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
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}

function safeJoin(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0]);
  const clean = path.normalize(decoded).replace(/^([/\\])+/, '');
  const full = path.join(root, clean);
  if (!full.startsWith(root)) return null;
  return full;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 20_000_000) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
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

function readGallery() {
  try {
    const gallery = normalizeGallery(JSON.parse(fs.readFileSync(drawingFile, 'utf8')));
    let changed = false;
    gallery.drawings.forEach((drawing, index) => {
      if (!drawing.id) {
        drawing.id = `draw-${Date.now()}-${index}`;
        changed = true;
      }
    });
    if (changed) writeJson(drawingFile, gallery);
    return gallery;
  } catch {
    return { drawings: [] };
  }
}

function writeJson(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

const server = http.createServer(async (req, res) => {
  const url = req.url || '/';

  if (url.startsWith('/api/library')) {
    if (req.method === 'GET') {
      try {
        send(res, 200, JSON.stringify(library.readLibrary()), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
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
        library.writeLibrary(data);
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
      const photo = library.photoById(id);
      if (!photo) return send(res, 404, 'Снимок не найден');
      if (photo.drive_file_id) {
        const file = await downloadDriveFile(root, photo.drive_file_id);
        const type = photo.mime || file.mime || 'application/octet-stream';
        send(res, 200, file.buf, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        return;
      }
      const local = photo.local_src ? safeJoin(`/${photo.local_src}`) : null;
      if (!local || !fs.existsSync(local)) return send(res, 404, 'Файл снимка не найден');
      const buf = fs.readFileSync(local);
      const type = types[path.extname(local).toLowerCase()] || 'application/octet-stream';
      send(res, 200, buf, { 'Content-Type': type, 'Cache-Control': 'no-store' });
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
      const gallery = readGallery();
      send(res, 200, JSON.stringify(gallery), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return;
    }
    if (req.method === 'PUT' || req.method === 'POST') {
      try {
        const raw = await readBody(req);
        const data = JSON.parse(raw);
        if (!validDrawing(data) || !data.strokes.length) return send(res, 400, 'Неверная структура рисунка');
        const gallery = readGallery();
        gallery.drawings.push(cropDrawing(data));
        gallery.drawings = gallery.drawings.slice(-30);
        writeJson(drawingFile, gallery);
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
        const gallery = readGallery();
        const next = gallery.drawings.filter((drawing) => drawing.id !== id);
        if (next.length === gallery.drawings.length) return send(res, 404, 'Рисунок не найден');
        gallery.drawings = next;
        writeJson(drawingFile, gallery);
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

server.listen(port, '127.0.0.1', async () => {
  console.log(`Библиотека воспоминаний: http://127.0.0.1:${port}`);
  if (driveStatus(root).ready) {
    try {
      const result = await syncDrive(root, library);
      console.log(`Google Диск: ${result.photos || 0} снимков`);
    } catch (err) {
      console.error('Google Диск:', err.message);
    }
  }
});
