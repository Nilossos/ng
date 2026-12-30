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
      sort_order INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      photo_id TEXT NOT NULL,
      author TEXT NOT NULL,
      text TEXT NOT NULL,
      sort_order INTEGER NOT NULL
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
    upsertDrivePhoto: async (photo) => upsertDrivePhoto(db, photo),
    driveAlbums: async () => db.prepare(`
      SELECT albums.id, albums.title, themes.id AS theme_id
      FROM albums JOIN themes ON themes.id = albums.theme_id
      WHERE themes.id = 'drive'
      ORDER BY albums.sort_order
    `).all(),
    readGallery: async () => readGallery(db),
    writeGallery: async (gallery) => writeGallery(db, gallery),
  };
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
        INSERT INTO albums(id, theme_id, title, caption, preview_photo_id, tags, people, day, note, story, sort_order)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        album.id, album.theme_id, album.title, album.caption, album.preview_photo_id,
        album.tags, album.people, album.day, album.note, album.story, album.sort_order,
      );
    });

    flat.photos.forEach((photo) => {
      db.prepare(`
        INSERT INTO photos(
          id, album_id, local_src, drive_file_id, mime, caption, description,
          like_count, liked, warm_count, remember_count, sort_order
        ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        photo.id, photo.album_id, photo.local_src, photo.drive_file_id, photo.mime,
        photo.caption, photo.description, photo.like_count, photo.liked,
        photo.warm_count, photo.remember_count, photo.sort_order,
      );
    });

    flat.comments.forEach((comment) => {
      db.prepare('INSERT INTO comments(photo_id, author, text, sort_order) VALUES(?, ?, ?, ?)')
        .run(comment.photo_id, comment.author, comment.text, comment.sort_order);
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
