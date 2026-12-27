import { b64url, fromB64url } from './invite';

export interface BackupBookmark {
  url: string;
  title: string;
  tags: string[];
  createdAt: number;
  hidden: boolean;
  expiresAt?: number;
}

export interface BackupReading {
  url: string;
  title: string;
  tags: string[];
  addedAt: number;
  completedAt: number | null;
  hidden: boolean;
  expiresAt?: number;
}

export interface NeonmarkBackup {
  format: 'neonmark-backup';
  version: 1;
  exportedAt: number;
  bookmarks: BackupBookmark[];
  reading: BackupReading[];
}

export interface EncryptedBackup {
  format: 'neonmark-encrypted-backup';
  version: 1 | 2;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface BrowserBookmark {
  url: string;
  title: string;
  tags: string[];
}

const BACKUP_ITERATIONS = 600_000;
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

function bs(data: Uint8Array): BufferSource {
  return data as unknown as BufferSource;
}

function cleanTags(raw: unknown): string[] {
  const parts: string[] = [];
  if (Array.isArray(raw)) {
    for (const value of raw) if (typeof value === 'string') parts.push(value);
  } else if (typeof raw === 'string') {
    parts.push(...raw.split(/[,\u3001]/));
  }
  const tags: string[] = [];
  for (const rawTag of parts) {
    const tag = rawTag.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-').slice(0, 24);
    if (tag && !tags.includes(tag)) tags.push(tag);
    if (tags.length >= 8) break;
  }
  return tags;
}

function cleanTitle(title: unknown, url: string): string {
  const text = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
  if (text) return text;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function cleanUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function cleanTimestamp(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function cleanExpires(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

/** Generate a high-entropy password in easy-to-read groups (XXXX-XXXX-XXXX-XXXX-XXXX). */
export function generateBackupPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let raw = '';
  for (let i = 0; i < bytes.length; i += 1) raw += PASSWORD_ALPHABET[bytes[i] % PASSWORD_ALPHABET.length];
  return raw.match(/.{1,4}/g)?.join('-') ?? raw;
}

function backupAad(version: 1 | 2, kdf: string, iterations: number, salt: string, iv: string): Uint8Array {
  return new TextEncoder().encode(`neonmark-encrypted-backup:${version}:${kdf}:${iterations}:${salt}:${iv}`);
}

export async function encryptBackupData(
  data: NeonmarkBackup,
  password: string,
): Promise<EncryptedBackup> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const version = 2 as const;
  const saltText = b64url(salt);
  const ivText = b64url(iv);
  const material = await crypto.subtle.importKey(
    'raw',
    bs(new TextEncoder().encode(password)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bs(salt), iterations: BACKUP_ITERATIONS },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: bs(iv),
        additionalData: bs(backupAad(version, 'PBKDF2-SHA256', BACKUP_ITERATIONS, saltText, ivText)),
      },
      key,
      bs(new TextEncoder().encode(JSON.stringify(data))),
    ),
  );
  return {
    format: 'neonmark-encrypted-backup',
    version,
    kdf: 'PBKDF2-SHA256',
    iterations: BACKUP_ITERATIONS,
    salt: saltText,
    iv: ivText,
    ciphertext: b64url(cipher),
  };
}

export async function decryptBackupData(
  envelope: EncryptedBackup,
  password: string,
): Promise<NeonmarkBackup> {
  try {
    if (
      envelope.format !== 'neonmark-encrypted-backup' ||
      envelope.kdf !== 'PBKDF2-SHA256' ||
      (envelope.version !== 1 && envelope.version !== 2)
    ) {
      throw new Error('BAD_ENVELOPE');
    }
    const salt = fromB64url(envelope.salt);
    const iv = fromB64url(envelope.iv);
    const cipher = fromB64url(envelope.ciphertext);
    if (salt.byteLength < 8 || iv.byteLength !== 12 || cipher.byteLength < 16) throw new Error('BAD_ENVELOPE');
    const iterations =
      Number.isInteger(envelope.iterations) && envelope.iterations >= 10_000 && envelope.iterations <= 2_000_000
        ? envelope.iterations
        : BACKUP_ITERATIONS;
    const material = await crypto.subtle.importKey(
      'raw',
      bs(new TextEncoder().encode(password)),
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt: bs(salt), iterations },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt'],
    );
    const decryptParams: AesGcmParams = { name: 'AES-GCM', iv: bs(iv) };
    if (envelope.version === 2) {
      decryptParams.additionalData = bs(
        backupAad(2, 'PBKDF2-SHA256', iterations, envelope.salt, envelope.iv),
      );
    }
    const plain = await crypto.subtle.decrypt(decryptParams, key, bs(cipher));
    const parsed = JSON.parse(new TextDecoder().decode(plain)) as unknown;
    return normalizeBackupData(parsed);
  } catch {
    throw new Error('BAD_PASSWORD');
  }
}

export function normalizeBackupData(input: unknown): NeonmarkBackup {
  if (!input || typeof input !== 'object') throw new Error('INVALID_BACKUP');
  const obj = input as Record<string, unknown>;
  if (obj.format !== 'neonmark-backup' || obj.version !== 1) throw new Error('INVALID_BACKUP');
  const now = Date.now();
  const bookmarks: BackupBookmark[] = [];
  if (Array.isArray(obj.bookmarks)) {
    for (const raw of obj.bookmarks) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const url = cleanUrl(item.url);
      if (!url) continue;
      const entry: BackupBookmark = {
        url,
        title: cleanTitle(item.title, url),
        tags: cleanTags(item.tags),
        createdAt: cleanTimestamp(item.createdAt, now),
        hidden: item.hidden === true,
      };
      const expiresAt = cleanExpires(item.expiresAt);
      if (expiresAt) entry.expiresAt = expiresAt;
      bookmarks.push(entry);
      if (bookmarks.length >= 20_000) break;
    }
  }
  const reading: BackupReading[] = [];
  if (Array.isArray(obj.reading)) {
    for (const raw of obj.reading) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const url = cleanUrl(item.url);
      if (!url) continue;
      const entry: BackupReading = {
        url,
        title: cleanTitle(item.title, url),
        tags: cleanTags(item.tags),
        addedAt: cleanTimestamp(item.addedAt, now),
        completedAt:
          typeof item.completedAt === 'number' && Number.isFinite(item.completedAt) && item.completedAt > 0
            ? Math.floor(item.completedAt)
            : null,
        hidden: item.hidden === true,
      };
      const expiresAt = cleanExpires(item.expiresAt);
      if (expiresAt) entry.expiresAt = expiresAt;
      reading.push(entry);
      if (reading.length >= 20_000) break;
    }
  }
  return {
    format: 'neonmark-backup',
    version: 1,
    exportedAt: cleanTimestamp(obj.exportedAt, now),
    bookmarks,
    reading,
  };
}

export function parseBackupJson(text: string): NeonmarkBackup | EncryptedBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('INVALID_JSON');
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('INVALID_BACKUP');
  const obj = parsed as Record<string, unknown>;
  if (obj.format === 'neonmark-encrypted-backup') {
    if (
      (obj.version !== 1 && obj.version !== 2) ||
      obj.kdf !== 'PBKDF2-SHA256' ||
      typeof obj.salt !== 'string' ||
      typeof obj.iv !== 'string' ||
      typeof obj.ciphertext !== 'string' ||
      typeof obj.iterations !== 'number'
    ) {
      throw new Error('INVALID_BACKUP');
    }
    return obj as unknown as EncryptedBackup;
  }
  return normalizeBackupData(parsed);
}

export function isEncryptedBackup(value: NeonmarkBackup | EncryptedBackup): value is EncryptedBackup {
  return value.format === 'neonmark-encrypted-backup';
}

export function serializeBackup(value: NeonmarkBackup | EncryptedBackup): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function downloadTextFile(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Netscape Bookmark File Format importable by Chrome, Firefox, Edge and Safari. */
export function buildBrowserBookmarkHtml(data: NeonmarkBackup): string {
  const link = (url: string, title: string, tags: string[], timestamp: number): string => {
    const attrs = [
      `HREF="${escapeHtml(url)}"`,
      `ADD_DATE="${Math.floor(timestamp / 1000)}"`,
      tags.length > 0 ? `TAGS="${escapeHtml(tags.join(','))}"` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return `        <DT><A ${attrs}>${escapeHtml(title)}</A>`;
  };
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<!-- automatically generated -->',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>BABEL NEST Bookmarks</TITLE>',
    '<H1>BABEL NEST Bookmarks</H1>',
    '<DL><p>',
    '    <DT><H3>BABEL NEST Bookmarks</H3>',
    '    <DL><p>',
    ...data.bookmarks.map((item) => link(item.url, item.title, item.tags, item.createdAt)),
    '    </DL><p>',
  ];
  if (data.reading.length > 0) {
    lines.push(
      '    <DT><H3>BABEL NEST Reading List</H3>',
      '    <DL><p>',
      ...data.reading.map((item) => link(item.url, item.title, item.tags, item.addedAt)),
      '    </DL><p>',
    );
  }
  lines.push('</DL><p>', '');
  return lines.join('\n');
}

export function parseBrowserBookmarkHtml(html: string): BrowserBookmark[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const items: BrowserBookmark[] = [];
  const seen = new Set<string>();
  for (const anchor of doc.querySelectorAll('a[href]')) {
    const url = cleanUrl(anchor.getAttribute('href'));
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = cleanTitle(anchor.textContent ?? '', url);
    const tags = cleanTags(anchor.getAttribute('tags') ?? anchor.getAttribute('TAGS') ?? '');
    items.push({ url, title, tags });
    if (items.length >= 20_000) break;
  }
  return items;
}
