import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openLibraryDb(root) {
  const dbFile = path.join(root, 'data', 'library.db');
  const jsonFile = path.join(root, 'data', 'library.json');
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
  `);

  const photoCount = db.prepare('SELECT COUNT(*) AS n FROM photos').get().n;
  if (!photoCount && fs.existsSync(jsonFile)) {
    importLibrary(db, JSON.parse(fs.readFileSync(jsonFile, 'utf8')));
  }

  return {
    db,
    readLibrary: () => readLibrary(db),
    writeLibrary: (data) => writeLibrary(db, data),
    photoById: (id) => db.prepare('SELECT * FROM photos WHERE id = ?').get(id),
    upsertDrivePhoto: (photo) => upsertDrivePhoto(db, photo),
    driveAlbums: () => db.prepare(`
      SELECT albums.id, albums.title, themes.id AS theme_id
      FROM albums JOIN themes ON themes.id = albums.theme_id
      WHERE themes.id = 'drive'
      ORDER BY albums.sort_order
    `).all(),
  };
}

function parseJson(value, fallback) {
  try {
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function photoUrl(photo) {
  return `/api/photo/${encodeURIComponent(photo.id)}`;
}

function importLibrary(db, data) {
  writeLibrary(db, data, { keepLocalSrc: true });
}

function writeLibrary(db, data, options = {}) {
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM comments; DELETE FROM photos; DELETE FROM albums; DELETE FROM themes; DELETE FROM quotes;');
    db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run('greeting', JSON.stringify(data.greeting || {}));

    (data.themes || []).forEach((theme, themeIndex) => {
      db.prepare(`
        INSERT INTO themes(id, title, kicker, blurb, accent, sort_order)
        VALUES(?, ?, ?, ?, ?, ?)
      `).run(theme.id, theme.title || '', theme.kicker || '', theme.blurb || '', theme.accent || '', themeIndex);

      (theme.cards || []).forEach((card, cardIndex) => {
        const album = card.album || [];
        db.prepare(`
          INSERT INTO albums(id, theme_id, title, caption, preview_photo_id, tags, people, day, note, story, sort_order)
          VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          card.id,
          theme.id,
          card.title || '',
          card.caption || '',
          album[0]?.id || null,
          JSON.stringify(card.tags || []),
          JSON.stringify(card.people || []),
          card.day || '',
          card.note || '',
          JSON.stringify(card.story || []),
          cardIndex,
        );

        album.forEach((shot, shotIndex) => {
          const fallback = shotIndex === 0 ? (card.reactions || {}) : {};
          const reactions = shot.reactions || fallback;
          const rawSrc = shot.localSrc || shot.src || '';
          const localSrc = rawSrc.startsWith('/api/photo/') ? '' : rawSrc;
          db.prepare(`
            INSERT INTO photos(
              id, album_id, local_src, drive_file_id, mime, caption, description,
              like_count, liked, warm_count, remember_count, sort_order
            ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            shot.id,
            card.id,
            localSrc,
            shot.driveFileId || null,
            shot.mime || '',
            shot.caption || '',
            shot.description || shot.caption || '',
            Number(reactions.like || 0),
            shot.liked || (shotIndex === 0 && card.liked) ? 1 : 0,
            Number(reactions.warm || 0),
            Number(reactions.remember || 0),
            shotIndex,
          );

          const comments = (shot.comments && shot.comments.length) ? shot.comments : (shotIndex === 0 ? (card.comments || []) : []);
          comments.forEach((comment, commentIndex) => {
            db.prepare('INSERT INTO comments(photo_id, author, text, sort_order) VALUES(?, ?, ?, ?)')
              .run(shot.id, comment.author || 'Гость', comment.text || '', commentIndex);
          });
        });
      });
    });

    (data.quotes || []).forEach((quote, index) => {
      db.prepare('INSERT INTO quotes(text, note, sort_order) VALUES(?, ?, ?)')
        .run(quote.text || '', quote.note || '', index);
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function readLibrary(db) {
  const greetingRow = db.prepare('SELECT value FROM meta WHERE key = ?').get('greeting');
  const themes = db.prepare('SELECT * FROM themes ORDER BY sort_order').all().map((theme) => ({
    id: theme.id,
    title: theme.title,
    kicker: theme.kicker,
    blurb: theme.blurb,
    accent: theme.accent,
    cards: db.prepare('SELECT * FROM albums WHERE theme_id = ? ORDER BY sort_order').all(theme.id).map((album) => {
      const photos = db.prepare('SELECT * FROM photos WHERE album_id = ? ORDER BY sort_order').all(album.id);
      const preview = photos.find((photo) => photo.id === album.preview_photo_id) || photos[0];
      return {
        id: album.id,
        title: album.title,
        preview: preview ? photoUrl(preview) : '',
        caption: album.caption,
        tags: parseJson(album.tags, []),
        people: parseJson(album.people, []),
        day: album.day,
        note: album.note,
        story: parseJson(album.story, []),
        album: photos.map((photo) => ({
          id: photo.id,
          src: photoUrl(photo),
          localSrc: photo.local_src || '',
          driveFileId: photo.drive_file_id || '',
          mime: photo.mime || '',
          caption: photo.caption || '',
          description: photo.description || '',
          liked: !!photo.liked,
          reactions: {
            like: photo.like_count,
            warm: photo.warm_count,
            remember: photo.remember_count,
          },
          comments: db.prepare('SELECT author, text FROM comments WHERE photo_id = ? ORDER BY sort_order').all(photo.id),
        })),
      };
    }),
  }));

  return {
    greeting: greetingRow ? parseJson(greetingRow.value, {}) : {},
    themes,
    quotes: db.prepare('SELECT text, note FROM quotes ORDER BY sort_order').all(),
  };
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
