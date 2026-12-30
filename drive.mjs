import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml']);

export function driveConfig(root) {
  const credFile = path.join(root, 'data', 'google-service-account.json');
  const driveFile = path.join(root, 'data', 'drive.json');
  let folderId = process.env.GOOGLE_DRIVE_FOLDER_ID || '';
  if (!folderId && fs.existsSync(driveFile)) {
    try {
      folderId = JSON.parse(fs.readFileSync(driveFile, 'utf8')).folderId || '';
    } catch {
      folderId = '';
    }
  }
  const ready = !!(folderId && fs.existsSync(credFile));
  return { credFile, driveFile, folderId, ready };
}

export function driveStatus(root) {
  const config = driveConfig(root);
  return {
    ready: config.ready,
    folderId: config.folderId || '',
    hasCredentials: fs.existsSync(config.credFile),
  };
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

async function accessToken(credFile) {
  const creds = JSON.parse(fs.readFileSync(credFile, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64url(JSON.stringify({
    iss: creds.client_email,
    scope: 'https://www.googleapis.com/auth/drive.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  const jwt = `${header}.${claim}.${signer.sign(creds.private_key, 'base64url')}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  if (!res.ok) throw new Error('Не удалось войти в Google Диск');
  const data = await res.json();
  return data.access_token;
}

async function driveGet(token, url) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error('Google Диск не ответил');
  return res;
}

async function listChildren(token, folderId) {
  const files = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType)',
      pageSize: '1000',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await driveGet(token, `https://www.googleapis.com/drive/v3/files?${params}`);
    const data = await res.json();
    files.push(...(data.files || []));
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return files;
}

export async function downloadDriveFile(root, fileId) {
  const config = driveConfig(root);
  if (!config.ready) throw new Error('Google Диск ещё не подключён');
  const cacheDir = path.join(root, 'data', 'drive-cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const cacheFile = path.join(cacheDir, fileId);
  if (fs.existsSync(cacheFile)) {
    return { buf: fs.readFileSync(cacheFile), mime: '' };
  }
  const token = await accessToken(config.credFile);
  const res = await driveGet(token, `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(cacheFile, buf);
  return { buf, mime: res.headers.get('content-type') || 'application/octet-stream' };
}

export async function syncDrive(root, library) {
  const config = driveConfig(root);
  if (!config.ready) {
    return { ok: false, reason: 'need-setup', ...driveStatus(root) };
  }

  const token = await accessToken(config.credFile);
  const children = await listChildren(token, config.folderId);
  const folders = children.filter((file) => file.mimeType === 'application/vnd.google-apps.folder');
  const rootImages = children.filter((file) => IMAGE_TYPES.has(file.mimeType));
  const groups = [];

  if (rootImages.length) groups.push({ id: 'drive-root', title: 'С Диска', files: rootImages });
  for (const folder of folders) {
    const files = (await listChildren(token, folder.id)).filter((file) => IMAGE_TYPES.has(file.mimeType));
    if (files.length) groups.push({ id: `drive-${folder.id}`, title: folder.name, files });
  }

  const data = await library.readLibrary();
  let theme = data.themes.find((item) => item.id === 'drive');
  if (!theme) {
    theme = {
      id: 'drive',
      title: 'Google Диск',
      kicker: 'Все фото',
      blurb: 'Снимки из подключённой папки Google Диска.',
      accent: '#6d8490',
      cards: [],
    };
    data.themes.push(theme);
  }

  groups.forEach((group) => {
    let card = theme.cards.find((item) => item.id === group.id);
    if (!card) {
      card = {
        id: group.id,
        title: group.title,
        preview: '',
        caption: group.title,
        tags: [],
        people: [],
        story: [],
        album: [],
      };
      theme.cards.push(card);
    }
    card.title = group.title;
    group.files.forEach((file, index) => {
      const photoId = `drive-${file.id}`;
      const caption = file.name.replace(/\.[^.]+$/, '');
      const existing = card.album.find((shot) => shot.id === photoId);
      if (existing) {
        existing.caption = existing.caption || caption;
        existing.driveFileId = file.id;
        existing.mime = file.mimeType;
        return;
      }
      card.album.push({
        id: photoId,
        src: `/api/photo/${encodeURIComponent(photoId)}`,
        localSrc: '',
        driveFileId: file.id,
        mime: file.mimeType,
        caption,
        description: '',
        comments: [],
        reactions: { like: 0, warm: 0, remember: 0 },
      });
    });
    card.album.sort((a, b) => {
      const ai = group.files.findIndex((file) => `drive-${file.id}` === a.id);
      const bi = group.files.findIndex((file) => `drive-${file.id}` === b.id);
      return (ai < 0 ? 9999 : ai) - (bi < 0 ? 9999 : bi);
    });
    card.preview = card.album[0]?.src || '';
  });

  await library.writeLibrary(data);
  return { ok: true, albums: groups.length, photos: groups.reduce((sum, group) => sum + group.files.length, 0) };
}
