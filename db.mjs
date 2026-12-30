import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { assembleLibrary, drawingFromRow, flattenLibrary, parseJson } from './library-model.mjs';

export function openLibraryDb(root) {
  const dbFile = path.join(root, 'data', 'library.db');
  const jsonFile = path.join(root, 'data', 'library.json');
  const drawingFile = path.join(root, 'data', 'drawing.json');
  const db = new DatabaseSync(dbFile);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS themes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      kicker TEXT,
      blurb TEXT,
      accent TEXT,
      sort_order INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS albums (
      id TEXT PRIMARY KEY,
      theme_id TEXT NOT NULL,
      title TEXT NOT NULL,
      caption TEXT,
      preview_photo_id TEXT,
      tags TEXT,
      people TEXT,
      day TEXT,
      note TEXT,
      story TEXT,
      owner_id TEXT,
      owner_name TEXT,
      sort_order INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS photos (
      id TEXT PRIMARY KEY,
      album_id TEXT NOT NULL,
      local_src TEXT,
      drive_file_id TEXT,
      mime TEXT,
      caption TEXT,
      description TEXT,
      like_count INTEGER NOT NULL DEFAULT 0,
      liked INTEGER NOT NULL DEFAULT 0,
      warm_count INTEGER NOT NULL DEFAULT 0,
      remember_count INTEGER NOT NULL DEFAULT 0,
      image_data BLOB,
      sort_order INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      photo_id TEXT NOT NULL,
      user_id TEXT,
      author TEXT NOT NULL,
      text TEXT NOT NULL,
      sort_order INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      login TEXT UNIQUE,
      email TEXT,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quotes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      note TEXT,
      sort_order INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS drawings (
      id TEXT PRIMARY KEY,
      cols INTEGER NOT NULL,
      rows INTEGER NOT NULL,
      cell INTEGER NOT NULL,
      gap INTEGER NOT NULL,
      duration INTEGER NOT NULL,
      strokes TEXT NOT NULL,
      sort_order INTEGER NOT NULL
    );
  `);

  addColumn(db, 'albums', 'owner_id', 'TEXT');
  addColumn(db, 'albums', 'owner_name', 'TEXT');
  addColumn(db, 'photos', 'image_data', 'BLOB');
  addColumn(db, 'comments', 'user_id', 'TEXT');
  addColumn(db, 'users', 'login', 'TEXT');
  addColumn(db, 'users', 'is_admin', 'INTEGER NOT NULL DEFAULT 0');
  db.exec(`
    UPDATE users SET login = lower(email) WHERE (login IS NULL OR login = '') AND email IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS users_login_idx ON users(login);
  `);

  const photoCount = db.prepare('SELECT COUNT(*) AS n FROM photos').get().n;
  if (!photoCount && fs.existsSync(jsonFile)) {
    writeLibrary(db, JSON.parse(fs.readFileSync(jsonFile, 'utf8')));
  }

  const drawingCount = db.prepare('SELECT COUNT(*) AS n FROM drawings').get().n;
  if (!drawingCount && fs.existsSync(drawingFile)) {
    writeGallery(db, readSeedGallery(drawingFile));
  }

  return {
    kind: 'sqlite',
    readLibrary: async () => readLibrary(db),
    writeLibrary: async (data) => writeLibrary(db, data),
    photoById: async (id) => db.prepare('SELECT * FROM photos WHERE id = ?').get(id),
    albumById: async (id) => db.prepare('SELECT * FROM albums WHERE id = ?').get(id),
    upsertDrivePhoto: async (photo) => upsertDrivePhoto(db, photo),
    driveAlbums: async () => db.prepare(`
      SELECT albums.id, albums.title, themes.id AS theme_id
      FROM albums JOIN themes ON themes.id = albums.theme_id
      WHERE themes.id = 'drive'
      ORDER BY albums.sort_order
    `).all(),
    readGallery: async () => readGallery(db),
    writeGallery: async (gallery) => writeGallery(db, gallery),
    createUser: async (user) => createUser(db, user),
    findUserByLogin: async (login) => db.prepare('SELECT * FROM users WHERE login = ?').get(login),
    findAdmin: async () => db.prepare('SELECT * FROM users WHERE is_admin = 1 LIMIT 1').get(),
    listUsers: async () => db.prepare('SELECT id, login, name, is_admin FROM users ORDER BY created_at').all(),
    findUserById: async (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id),
    createSession: async (session) => createSession(db, session),
    findSession: async (tokenHash) => findSession(db, tokenHash),
    deleteSession: async (tokenHash) => db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash),
    addComment: async (comment) => addComment(db, comment),
    createAlbum: async (album) => createAlbum(db, album),
    addAlbumPhoto: async (photo) => addAlbumPhoto(db, photo),
  };
}

function addColumn(db, table, name, decl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((col) => col.name === name)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${decl}`);
  }
}

function readSeedGallery(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && Array.isArray(raw.drawings)) return { drawings: raw.drawings };
    if (raw && Array.isArray(raw.strokes)) return { drawings: [raw] };
  } catch {
    return { drawings: [] };
  }
  return { drawings: [] };
}

function writeLibrary(db, data) {
  const flat = flattenLibrary(data);
  const media = new Map(db.prepare('SELECT id, local_src, image_data FROM photos').all().map((row) => [row.id, row]));
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM comments; DELETE FROM photos; DELETE FROM albums; DELETE FROM themes; DELETE FROM quotes;');
    db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run('greeting', JSON.stringify(flat.greeting));

    flat.themes.forEach((theme) => {
      db.prepare(`
        INSERT INTO themes(id, title, kicker, blurb, accent, sort_order)
        VALUES(?, ?, ?, ?, ?, ?)
      `).run(theme.id, theme.title, theme.kicker, theme.blurb, theme.accent, theme.sort_order);
    });

    flat.albums.forEach((album) => {
      db.prepare(`
        INSERT INTO albums(id, theme_id, title, caption, preview_photo_id, tags, people, day, note, story, owner_id, owner_name, sort_order)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        album.id, album.theme_id, album.title, album.caption, album.preview_photo_id,
        album.tags, album.people, album.day, album.note, album.story, album.owner_id, album.owner_name, album.sort_order,
      );
    });

    flat.photos.forEach((photo) => {
      const kept = media.get(photo.id) || {};
      db.prepare(`
        INSERT INTO photos(
          id, album_id, local_src, drive_file_id, mime, caption, description,
          like_count, liked, warm_count, remember_count, image_data, sort_order
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        photo.id, photo.album_id, photo.local_src || kept.local_src || '', photo.drive_file_id, photo.mime,
        photo.caption, photo.description, photo.like_count, photo.liked,
        photo.warm_count, photo.remember_count, kept.image_data || null, photo.sort_order,
      );
    });

    flat.comments.forEach((comment) => {
      db.prepare('INSERT INTO comments(photo_id, user_id, author, text, sort_order) VALUES(?, ?, ?, ?, ?)')
        .run(comment.photo_id, comment.user_id || '', comment.author, comment.text, comment.sort_order);
    });

    flat.quotes.forEach((quote) => {
      db.prepare('INSERT INTO quotes(text, note, sort_order) VALUES(?, ?, ?)')
        .run(quote.text, quote.note, quote.sort_order);
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function readLibrary(db) {
  const greetingRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('greeting');
  return assembleLibrary({
    greeting: greetingRow ? parseJson(greetingRow.value, {}) : {},
    themes: db.prepare('SELECT * FROM themes ORDER BY sort_order').all(),
    albums: db.prepare('SELECT * FROM albums ORDER BY sort_order').all(),
    photos: db.prepare('SELECT * FROM photos ORDER BY sort_order').all(),
    comments: db.prepare('SELECT * FROM comments ORDER BY sort_order').all(),
    quotes: db.prepare('SELECT text, note FROM quotes ORDER BY sort_order').all(),
  });
}

function upsertDrivePhoto(db, photo) {
  const existing = db.prepare('SELECT id FROM photos WHERE drive_file_id = ?').get(photo.driveFileId);
  if (existing) {
    db.prepare('UPDATE photos SET caption = ?, mime = ?, album_id = ?, sort_order = ? WHERE id = ?')
      .run(photo.caption, photo.mime, photo.albumId, photo.sortOrder, existing.id);
    return existing.id;
  }
  db.prepare(`
    INSERT INTO photos(
      id, album_id, local_src, drive_file_id, mime, caption, description,
      like_count, liked, warm_count, remember_count, sort_order
    ) VALUES(?, ?, '', ?, ?, ?, ?, 0, 0, 0, 0, ?)
  `).run(photo.id, photo.albumId, photo.driveFileId, photo.mime, photo.caption, photo.caption, photo.sortOrder);
  return photo.id;
}

function readGallery(db) {
  return {
    drawings: db.prepare('SELECT * FROM drawings ORDER BY sort_order').all().map(drawingFromRow),
  };
}

function createUser(db, user) {
  db.prepare('INSERT INTO users(id, login, email, name, password_hash, is_admin, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)')
    .run(user.id, user.login, `${user.login}@accounts.local`, user.name || user.login, user.passwordHash, user.admin ? 1 : 0, Date.now());
  return db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
}

function createSession(db, session) {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  db.prepare('INSERT INTO sessions(id, user_id, token_hash, expires_at) VALUES(?, ?, ?, ?)')
    .run(session.id, session.userId, session.tokenHash, session.expiresAt);
}

function findSession(db, tokenHash) {
  const row = db.prepare(`
    SELECT sessions.expires_at, users.id, users.login, users.name, users.is_admin
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
  `).get(tokenHash);
  if (!row || row.expires_at < Date.now()) {
    if (row) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  return { id: row.id, login: row.login, name: row.name || row.login, is_admin: row.is_admin };
}

function addComment(db, comment) {
  const last = db.prepare('SELECT MAX(sort_order) AS n FROM comments WHERE photo_id = ?').get(comment.photoId);
  const sort = Number(last?.n);
  db.prepare('INSERT INTO comments(photo_id, user_id, author, text, sort_order) VALUES(?, ?, ?, ?, ?)')
    .run(comment.photoId, comment.userId, comment.author, comment.text, Number.isFinite(sort) ? sort + 1 : 0);
}

function ensureMineTheme(db) {
  const existing = db.prepare('SELECT id FROM themes WHERE id = ?').get('mine');
  if (existing) return;
  const last = db.prepare('SELECT MAX(sort_order) AS n FROM themes').get();
  db.prepare('INSERT INTO themes(id, title, kicker, blurb, accent, sort_order) VALUES(?, ?, ?, ?, ?, ?)')
    .run('mine', 'Свои альбомы', 'Личные истории', 'Альбомы, которые собрали вошедшие гости.', '#6d8490', Number(last?.n || 0) + 1);
}

function createAlbum(db, album) {
  ensureMineTheme(db);
  const last = db.prepare('SELECT MAX(sort_order) AS n FROM albums WHERE theme_id = ?').get('mine');
  db.prepare(`
    INSERT INTO albums(id, theme_id, title, caption, preview_photo_id, tags, people, day, note, story, owner_id, owner_name, sort_order)
    VALUES(?, 'mine', ?, ?, NULL, '[]', '[]', '', '', '[]', ?, ?, ?)
  `).run(album.id, album.title, album.caption, album.ownerId, album.ownerName, Number(last?.n || 0) + 1);
  return album.id;
}

function addAlbumPhoto(db, photo) {
  const last = db.prepare('SELECT MAX(sort_order) AS n FROM photos WHERE album_id = ?').get(photo.albumId);
  const sort = Number.isFinite(Number(last?.n)) ? Number(last.n) + 1 : 0;
  db.prepare(`
    INSERT INTO photos(
      id, album_id, local_src, drive_file_id, mime, caption, description,
      like_count, liked, warm_count, remember_count, image_data, sort_order
    ) VALUES(?, ?, '', NULL, ?, ?, ?, 0, 0, 0, 0, ?, ?)
  `).run(photo.id, photo.albumId, photo.mime, photo.caption, photo.caption, photo.imageData, sort);
  const album = db.prepare('SELECT preview_photo_id FROM albums WHERE id = ?').get(photo.albumId);
  if (album && !album.preview_photo_id) {
    db.prepare('UPDATE albums SET preview_photo_id = ? WHERE id = ?').run(photo.id, photo.albumId);
  }
  return photo.id;
}

function writeGallery(db, gallery) {
  const drawings = Array.isArray(gallery?.drawings) ? gallery.drawings : [];
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM drawings;');
    drawings.forEach((drawing, index) => {
      db.prepare(`
        INSERT INTO drawings(id, cols, rows, cell, gap, duration, strokes, sort_order)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        drawing.id || `draw-${Date.now()}-${index}`,
        Number(drawing.cols) || 1,
        Number(drawing.rows) || 1,
        Number(drawing.cell) || 20,
        Number(drawing.gap) || 2,
        Number(drawing.duration) || 0,
        JSON.stringify(drawing.strokes || []),
        index,
      );
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
