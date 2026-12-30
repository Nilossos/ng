import fs from 'node:fs';
import path from 'node:path';
import { assembleLibrary, drawingFromRow, flattenLibrary, parseJson } from './library-model.mjs';

export function postgresConfigured() {
  return !!(process.env.SQL_HOST || process.env.DATABASE_URL);
}

export async function openPostgresStore(root) {
  const { Pool } = await import('pg');
  const pool = new Pool(poolConfig());
  pool.on('error', (err) => {
    console.error('PostgreSQL:', err.message);
  });

  await pool.query('SELECT 1');
  await ensureSchema(pool);
  await seedIfEmpty(pool, root);

  return {
    kind: 'postgres',
    readLibrary: () => readLibrary(pool),
    writeLibrary: (data) => writeLibrary(pool, data),
    photoById: async (id) => {
      const result = await pool.query('SELECT * FROM photos WHERE id = $1', [id]);
      return result.rows[0];
    },
    albumById: async (id) => {
      const result = await pool.query('SELECT * FROM albums WHERE id = $1', [id]);
      return result.rows[0];
    },
    upsertDrivePhoto: (photo) => upsertDrivePhoto(pool, photo),
    driveAlbums: async () => {
      const result = await pool.query(`
        SELECT albums.id, albums.title, themes.id AS theme_id
        FROM albums JOIN themes ON themes.id = albums.theme_id
        WHERE themes.id = 'drive'
        ORDER BY albums.sort_order
      `);
      return result.rows;
    },
    readGallery: () => readGallery(pool),
    writeGallery: (gallery) => writeGallery(pool, gallery),
    createUser: (user) => createUser(pool, user),
    findUserByLogin: async (login) => {
      const result = await pool.query('SELECT * FROM users WHERE login = $1', [login]);
      return result.rows[0];
    },
    findAdmin: async () => {
      const result = await pool.query('SELECT * FROM users WHERE is_admin = 1 LIMIT 1');
      return result.rows[0];
    },
    listUsers: async () => {
      const result = await pool.query('SELECT id, login, name, is_admin FROM users ORDER BY created_at');
      return result.rows;
    },
    findUserById: async (id) => {
      const result = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
      return result.rows[0];
    },
    createSession: (session) => createSession(pool, session),
    findSession: (tokenHash) => findSession(pool, tokenHash),
    deleteSession: (tokenHash) => pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]),
    addComment: (comment) => addComment(pool, comment),
    createAlbum: (album) => createAlbum(pool, album),
    addAlbumPhoto: (photo) => addAlbumPhoto(pool, photo),
  };
}

function poolConfig() {
  if (process.env.SQL_HOST) {
    const unix = process.env.SQL_HOST.startsWith('/');
    return {
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      ssl: unix ? false : (process.env.SQL_SSL === 'true' ? { rejectUnauthorized: false } : undefined),
      max: 5,
    };
  }
  return {
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.SQL_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    max: 5,
  };
}

async function ensureSchema(pool) {
  await pool.query(`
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
      image_data BYTEA,
      sort_order INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS comments (
      id SERIAL PRIMARY KEY,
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
      created_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at BIGINT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quotes (
      id SERIAL PRIMARY KEY,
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
  await pool.query('ALTER TABLE albums ADD COLUMN IF NOT EXISTS owner_id TEXT');
  await pool.query('ALTER TABLE albums ADD COLUMN IF NOT EXISTS owner_name TEXT');
  await pool.query('ALTER TABLE photos ADD COLUMN IF NOT EXISTS image_data BYTEA');
  await pool.query('ALTER TABLE comments ADD COLUMN IF NOT EXISTS user_id TEXT');
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS login TEXT');
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin INTEGER NOT NULL DEFAULT 0');
  await pool.query("UPDATE users SET login = lower(email) WHERE (login IS NULL OR login = '') AND email IS NOT NULL");
  await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS users_login_idx ON users(login)');
}

async function seedIfEmpty(pool, root) {
  const photos = await pool.query('SELECT COUNT(*)::int AS n FROM photos');
  const jsonFile = path.join(root, 'data', 'library.json');
  if (!photos.rows[0].n && fs.existsSync(jsonFile)) {
    await writeLibrary(pool, JSON.parse(fs.readFileSync(jsonFile, 'utf8')));
  }

  const drawings = await pool.query('SELECT COUNT(*)::int AS n FROM drawings');
  const drawingFile = path.join(root, 'data', 'drawing.json');
  if (!drawings.rows[0].n && fs.existsSync(drawingFile)) {
    await writeGallery(pool, readSeedGallery(drawingFile));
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

async function withTransaction(pool, work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await work(client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function writeLibrary(pool, data) {
  const flat = flattenLibrary(data);
  const mediaRows = await pool.query('SELECT id, local_src, image_data FROM photos');
  const media = new Map(mediaRows.rows.map((row) => [row.id, row]));
  await withTransaction(pool, async (client) => {
    await client.query('DELETE FROM comments');
    await client.query('DELETE FROM photos');
    await client.query('DELETE FROM albums');
    await client.query('DELETE FROM themes');
    await client.query('DELETE FROM quotes');
    await client.query(
      'INSERT INTO meta(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ['greeting', JSON.stringify(flat.greeting)],
    );

    for (const theme of flat.themes) {
      await client.query(
        'INSERT INTO themes(id, title, kicker, blurb, accent, sort_order) VALUES($1, $2, $3, $4, $5, $6)',
        [theme.id, theme.title, theme.kicker, theme.blurb, theme.accent, theme.sort_order],
      );
    }

    for (const album of flat.albums) {
      await client.query(
        `INSERT INTO albums(id, theme_id, title, caption, preview_photo_id, tags, people, day, note, story, owner_id, owner_name, sort_order)
         VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          album.id, album.theme_id, album.title, album.caption, album.preview_photo_id,
          album.tags, album.people, album.day, album.note, album.story, album.owner_id, album.owner_name, album.sort_order,
        ],
      );
    }

    for (const photo of flat.photos) {
      const kept = media.get(photo.id) || {};
      await client.query(
        `INSERT INTO photos(
          id, album_id, local_src, drive_file_id, mime, caption, description,
          like_count, liked, warm_count, remember_count, image_data, sort_order
        ) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          photo.id, photo.album_id, photo.local_src || kept.local_src || '', photo.drive_file_id, photo.mime,
          photo.caption, photo.description, photo.like_count, photo.liked,
          photo.warm_count, photo.remember_count, kept.image_data || null, photo.sort_order,
        ],
      );
    }

    for (const comment of flat.comments) {
      await client.query(
        'INSERT INTO comments(photo_id, user_id, author, text, sort_order) VALUES($1, $2, $3, $4, $5)',
        [comment.photo_id, comment.user_id || '', comment.author, comment.text, comment.sort_order],
      );
    }

    for (const quote of flat.quotes) {
      await client.query(
        'INSERT INTO quotes(text, note, sort_order) VALUES($1, $2, $3)',
        [quote.text, quote.note, quote.sort_order],
      );
    }
  });
}

async function readLibrary(pool) {
  const greeting = await pool.query('SELECT value FROM meta WHERE key = $1', ['greeting']);
  const themes = await pool.query('SELECT * FROM themes ORDER BY sort_order');
  const albums = await pool.query('SELECT * FROM albums ORDER BY sort_order');
  const photos = await pool.query('SELECT * FROM photos ORDER BY sort_order');
  const comments = await pool.query('SELECT * FROM comments ORDER BY sort_order');
  const quotes = await pool.query('SELECT text, note FROM quotes ORDER BY sort_order');
  return assembleLibrary({
    greeting: greeting.rows[0] ? parseJson(greeting.rows[0].value, {}) : {},
    themes: themes.rows,
    albums: albums.rows,
    photos: photos.rows,
    comments: comments.rows,
    quotes: quotes.rows,
  });
}

async function upsertDrivePhoto(pool, photo) {
  const existing = await pool.query('SELECT id FROM photos WHERE drive_file_id = $1', [photo.driveFileId]);
  if (existing.rows[0]) {
    await pool.query(
      'UPDATE photos SET caption = $1, mime = $2, album_id = $3, sort_order = $4 WHERE id = $5',
      [photo.caption, photo.mime, photo.albumId, photo.sortOrder, existing.rows[0].id],
    );
    return existing.rows[0].id;
  }
  await pool.query(
    `INSERT INTO photos(
      id, album_id, local_src, drive_file_id, mime, caption, description,
      like_count, liked, warm_count, remember_count, sort_order
    ) VALUES($1, $2, '', $3, $4, $5, $6, 0, 0, 0, 0, $7)`,
    [photo.id, photo.albumId, photo.driveFileId, photo.mime, photo.caption, photo.caption, photo.sortOrder],
  );
  return photo.id;
}

async function readGallery(pool) {
  const result = await pool.query('SELECT * FROM drawings ORDER BY sort_order');
  return { drawings: result.rows.map(drawingFromRow) };
}

async function createUser(pool, user) {
  await pool.query(
    'INSERT INTO users(id, login, email, name, password_hash, is_admin, created_at) VALUES($1, $2, $3, $4, $5, $6, $7)',
    [user.id, user.login, `${user.login}@accounts.local`, user.name || user.login, user.passwordHash, user.admin ? 1 : 0, Date.now()],
  );
  const result = await pool.query('SELECT * FROM users WHERE id = $1', [user.id]);
  return result.rows[0];
}

async function createSession(pool, session) {
  await pool.query('DELETE FROM sessions WHERE expires_at < $1', [Date.now()]);
  await pool.query(
    'INSERT INTO sessions(id, user_id, token_hash, expires_at) VALUES($1, $2, $3, $4)',
    [session.id, session.userId, session.tokenHash, session.expiresAt],
  );
}

async function findSession(pool, tokenHash) {
  const result = await pool.query(`
    SELECT sessions.expires_at, users.id, users.login, users.name, users.is_admin
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = $1
  `, [tokenHash]);
  const row = result.rows[0];
  if (!row || Number(row.expires_at) < Date.now()) {
    if (row) await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
    return null;
  }
  return { id: row.id, login: row.login, name: row.name || row.login, is_admin: row.is_admin };
}

async function addComment(pool, comment) {
  const last = await pool.query('SELECT MAX(sort_order) AS n FROM comments WHERE photo_id = $1', [comment.photoId]);
  const sort = Number(last.rows[0]?.n);
  await pool.query(
    'INSERT INTO comments(photo_id, user_id, author, text, sort_order) VALUES($1, $2, $3, $4, $5)',
    [comment.photoId, comment.userId, comment.author, comment.text, Number.isFinite(sort) ? sort + 1 : 0],
  );
}

async function ensureMineTheme(pool) {
  const existing = await pool.query('SELECT id FROM themes WHERE id = $1', ['mine']);
  if (existing.rows[0]) return;
  const last = await pool.query('SELECT MAX(sort_order) AS n FROM themes');
  await pool.query(
    'INSERT INTO themes(id, title, kicker, blurb, accent, sort_order) VALUES($1, $2, $3, $4, $5, $6)',
    ['mine', 'Свои альбомы', 'Личные истории', 'Альбомы, которые собрали вошедшие гости.', '#6d8490', Number(last.rows[0]?.n || 0) + 1],
  );
}

async function createAlbum(pool, album) {
  await ensureMineTheme(pool);
  const last = await pool.query('SELECT MAX(sort_order) AS n FROM albums WHERE theme_id = $1', ['mine']);
  await pool.query(
    `INSERT INTO albums(id, theme_id, title, caption, preview_photo_id, tags, people, day, note, story, owner_id, owner_name, sort_order)
     VALUES($1, 'mine', $2, $3, NULL, '[]', '[]', '', '', '[]', $4, $5, $6)`,
    [album.id, album.title, album.caption, album.ownerId, album.ownerName, Number(last.rows[0]?.n || 0) + 1],
  );
  return album.id;
}

async function addAlbumPhoto(pool, photo) {
  const last = await pool.query('SELECT MAX(sort_order) AS n FROM photos WHERE album_id = $1', [photo.albumId]);
  const sort = Number.isFinite(Number(last.rows[0]?.n)) ? Number(last.rows[0].n) + 1 : 0;
  await pool.query(
    `INSERT INTO photos(
      id, album_id, local_src, drive_file_id, mime, caption, description,
      like_count, liked, warm_count, remember_count, image_data, sort_order
    ) VALUES($1, $2, '', NULL, $3, $4, $5, 0, 0, 0, 0, $6, $7)`,
    [photo.id, photo.albumId, photo.mime, photo.caption, photo.caption, photo.imageData, sort],
  );
  const album = await pool.query('SELECT preview_photo_id FROM albums WHERE id = $1', [photo.albumId]);
  if (album.rows[0] && !album.rows[0].preview_photo_id) {
    await pool.query('UPDATE albums SET preview_photo_id = $1 WHERE id = $2', [photo.id, photo.albumId]);
  }
  return photo.id;
}

async function writeGallery(pool, gallery) {
  const drawings = Array.isArray(gallery?.drawings) ? gallery.drawings : [];
  await withTransaction(pool, async (client) => {
    await client.query('DELETE FROM drawings');
    for (const [index, drawing] of drawings.entries()) {
      await client.query(
        `INSERT INTO drawings(id, cols, rows, cell, gap, duration, strokes, sort_order)
         VALUES($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          drawing.id || `draw-${Date.now()}-${index}`,
          Number(drawing.cols) || 1,
          Number(drawing.rows) || 1,
          Number(drawing.cell) || 20,
          Number(drawing.gap) || 2,
          Number(drawing.duration) || 0,
          JSON.stringify(drawing.strokes || []),
          index,
        ],
      );
    }
  });
}
