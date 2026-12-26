import * as Y from 'yjs';
import type { Core } from './wasm/pkg/neonmark_core.js';
import { createCore } from './core';
import { loadDocUpdate, loadSyncCursor, saveDocUpdate, saveSyncCursor, wipeLocalDatabase } from './db';
import { coreErrorMessage } from './errors';
import { newId } from './ids';
import { REMOTE_ORIGIN } from './origin';
import { i18n, setLocale, t, type Language } from './i18n.svelte';
import { SyncManager } from './sync.svelte';
import { b64url, fromB64url } from './invite';
import {
  emptySnapshot,
  type AddDraft,
  type ItemMeta,
  type ItemOptions,
  type MutationResult,
  type Snapshot,
  type Stats,
  type SyncOp,
  type ToastMessage,
  type ToastTone,
} from './types';

const DEVICE_KEY = 'neonmark.device-id';
const OP_PREFIX = 'op:';
const SETTINGS_KEY = 'neonmark.settings.v1';
const PRIVACY_KEY = 'neonmark.privacy.v1';
const PBKDF2_ITERATIONS = 210_000;
const DEFAULT_ACCENT = '#8ab4f8';

export type SwStatus = 'dev' | 'registering' | 'ready' | 'error';
export type ThemeMode = 'default' | 'dark' | 'light' | 'black';
export type ResolvedTheme = 'dark' | 'light' | 'black';
const THEME_MODES: readonly ThemeMode[] = ['default', 'dark', 'light', 'black'];
function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value);
}
export type LinkMode = 'external' | 'in-app';
const LINK_OPENER_PACKAGE = 'dev.neonmark.client';

interface StoredSettings {
  theme?: ThemeMode;
  accent?: string;
  accentSource?: 'custom' | 'system';
  linkMode?: LinkMode;
  language?: Language;
  designVersion?: number;
}

export interface PrivacyConfig {
  password?: { salt: string; hash: string; iterations: number };
  biometric?: { credentialId: string };
}

function cleanTags(raw: unknown): string[] {
  const parts: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) if (typeof item === 'string') parts.push(item);
  } else if (typeof raw === 'string') {
    parts.push(raw);
  }
  const tags: string[] = [];
  for (const rawTag of parts) {
    const tag = rawTag.normalize('NFKC').trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '-').slice(0, 24);
    if (tag && !tags.includes(tag)) tags.push(tag);
    if (tags.length >= 8) break;
  }
  return tags;
}

function sanitizeMeta(raw: unknown): ItemMeta | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const out: ItemMeta = {};
  const tags = cleanTags(value.tags);
  if (tags.length > 0) out.tags = tags;
  if (value.hidden === true) out.hidden = true;
  if (typeof value.expiresAt === 'number' && Number.isFinite(value.expiresAt) && value.expiresAt > 0) {
    out.expiresAt = Math.floor(value.expiresAt);
  }
  return Object.keys(out).length > 0 ? out : null;
}

function sanitizeMetaMap(raw: unknown): Record<string, ItemMeta> {
  const out: Record<string, ItemMeta> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(id)) continue;
    const meta = sanitizeMeta(value);
    if (meta) out[id] = meta;
  }
  return out;
}

function sanitizeHiddenTags(raw: unknown): Record<string, true> {
  const out: Record<string, true> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value !== true) continue;
    const clean = cleanTags(key)[0];
    if (clean) out[clean] = true;
  }
  return out;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return null;
  const value = parseInt(match[1], 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

function luminance([r, g, b]: [number, number, number]): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function makeAccentPalette(input: string, lightSurface: boolean): { accent: string; strong: string; ink: string; rgb: string } {
  let rgb = hexToRgb(input) ?? [138, 180, 248];
  let lum = luminance(rgb);
  if (lightSurface) {
    let guard = 0;
    while (lum > 0.42 && guard < 24) {
      rgb = [rgb[0] * 0.88, rgb[1] * 0.88, rgb[2] * 0.88];
      lum = luminance(rgb);
      guard += 1;
    }
  } else {
    let guard = 0;
    while (lum < 0.22 && guard < 24) {
      rgb = [rgb[0] + (255 - rgb[0]) * 0.14, rgb[1] + (255 - rgb[1]) * 0.14, rgb[2] + (255 - rgb[2]) * 0.14];
      lum = luminance(rgb);
      guard += 1;
    }
  }
  const strong = lightSurface
    ? [rgb[0] * 0.82, rgb[1] * 0.82, rgb[2] * 0.82] as [number, number, number]
    : [rgb[0] + (255 - rgb[0]) * 0.3, rgb[1] + (255 - rgb[1]) * 0.3, rgb[2] + (255 - rgb[2]) * 0.3] as [number, number, number];
  return {
    accent: rgbToHex(rgb),
    strong: rgbToHex(strong),
    ink: luminance(rgb) > 0.46 ? '#04150c' : '#ffffff',
    rgb: `${Math.round(rgb[0])}, ${Math.round(rgb[1])}, ${Math.round(rgb[2])}`,
  };
}

function probeSystemAccent(): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const probe = document.createElement('span');
    probe.style.cssText = 'position:fixed;left:-9999px;top:-9999px;color:AccentColor';
    document.body.appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!match) return null;
    return `#${[match[1], match[2], match[3]]
      .map((part) => Number(part).toString(16).padStart(2, '0'))
      .join('')}`;
  } catch {
    return null;
  }
}

async function pbkdf2Hash(password: string, salt: Uint8Array, iterations: number): Promise<string> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password) as unknown as BufferSource,
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as unknown as BufferSource, iterations },
    material,
    256,
  );
  return b64url(new Uint8Array(bits));
}


interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

/**
 * Application store.
 *
 * Data flow (single source of truth at rest = Yjs op log):
 *   UI -> Rust/Wasm core mutation -> immutable op -> Y.Map -> Y.Doc update
 *      -> IndexedDB snapshot + encrypted sync outbox (if configured)
 *   remote Y.Doc update -> Y.Map observer -> Rust/Wasm LWW `apply_ops`
 *      -> snapshot -> UI
 */
export class AppStore {
  snapshot = $state<Snapshot>(emptySnapshot());
  ready = $state(false);
  fatalError = $state<string | null>(null);
  online = $state(true);
  storageOk = $state(true);
  opCount = $state(0);
  docBytes = $state(0);
  lastSavedAt = $state<number | null>(null);
  toasts = $state<ToastMessage[]>([]);

  // PWA / environment state
  swStatus = $state<SwStatus>('dev');
  offlineReady = $state(false);
  standalone = $state(false);
  isIOS = $state(false);
  canInstall = $state(false);

  // Draft queued by a share target / extension deep link, consumed by add forms.
  pendingAdd = $state<AddDraft | null>(null);
  shareTarget = $state<{ url: string; title: string } | null>(null);
  private addDraftSeq = 0;

  // Item metadata (reading tags, hidden flag, auto-erase deadline)
  meta = $state<Record<string, ItemMeta>>({});
  // Tags hidden from normal tag UI (synced via Yjs)
  hiddenTags = $state<Record<string, true>>({});

  // Privacy / appearance / link behavior
  privateView = $state(false);
  privateUnlocked = $state(false);
  privateConfig = $state<PrivacyConfig>({});
  theme = $state<ThemeMode>('default');
  accent = $state(DEFAULT_ACCENT);
  accentSource = $state<'custom' | 'system'>('custom');
  linkMode = $state<LinkMode>('external');

  readonly sync: SyncManager;

  private ydoc: Y.Doc = new Y.Doc();
  private opsMap: Y.Map<SyncOp> = this.ydoc.getMap<SyncOp>('ops');
  private metaMap: Y.Map<ItemMeta> = this.ydoc.getMap<ItemMeta>('meta');
  private hiddenTagsMap: Y.Map<boolean> = this.ydoc.getMap<boolean>('hiddenTags');
  private core: Core | null = null;
  private knownOpIds = new Set<string>();
  private initialized = false;
  private storageAvailable = true;
  private persistQueued = false;
  private toastSeq = 0;
  private toastTimers = new Map<number, ReturnType<typeof setTimeout>>();
  private installPrompt: BeforeInstallPromptEvent | null = null;
  private expiryTimer: ReturnType<typeof setInterval> | undefined;
  private schemeQuery: MediaQueryList | undefined;

  constructor() {
    this.sync = new SyncManager({
      getFullUpdate: () => Y.encodeStateAsUpdate(this.ydoc),
      onRemoteUpdate: (update) => {
        Y.applyUpdate(this.ydoc, update, REMOTE_ORIGIN);
      },
      persistLocal: () => this.persistNow(true),
      loadCommittedCursor: () => loadSyncCursor(),
      saveCommittedCursor: async (cursor) => {
        try {
          await saveSyncCursor(cursor);
          return true;
        } catch {
          return false;
        }
      },
    });
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    try {
      const deviceId = this.loadDeviceId();
      this.core = await createCore(deviceId);

      try {
        const saved = await loadDocUpdate();
        if (saved && saved.byteLength > 0) {
          try {
            Y.applyUpdate(this.ydoc, saved, REMOTE_ORIGIN);
            this.docBytes = saved.byteLength;
          } catch (error) {
            this.ydoc.destroy();
            this.ydoc = new Y.Doc();
            this.opsMap = this.ydoc.getMap<SyncOp>('ops');
            this.metaMap = this.ydoc.getMap<ItemMeta>('meta');
            this.hiddenTagsMap = this.ydoc.getMap<boolean>('hiddenTags');
            this.docBytes = 0;
          }
        }
      } catch (error) {
        this.storageAvailable = false;
        this.storageOk = false;
      }

      const known = new Set<string>();
      const ops: SyncOp[] = [];
      for (const raw of this.opsMap.values()) {
        if (raw && typeof raw === 'object' && typeof (raw as SyncOp).id === 'string') {
          if (known.has(raw.id)) continue;
          known.add(raw.id);
          ops.push(raw);
        }
      }
      this.knownOpIds = known;
      this.meta = sanitizeMetaMap(this.metaMap.toJSON());
      this.hiddenTags = sanitizeHiddenTags(this.hiddenTagsMap.toJSON());
      const snapshotJson = this.core.load_ops(JSON.stringify(ops));
      this.snapshot = JSON.parse(snapshotJson) as Snapshot;
      this.opCount = known.size;

      this.initialized = true;
      this.attachReplication();
      this.ready = true;
      this.purgeExpired();
      if (this.expiryTimer) clearInterval(this.expiryTimer);
      this.expiryTimer = setInterval(() => this.purgeExpired(), 1000);
      if (!this.storageAvailable) {
        this.notify(t('k31'), 'error', 5000);
      }
      // Restore the persistent sync group and start online/offline sync.
      void this.sync.init();
    } catch (error) {
      this.fatalError = t('k200');
    }
  }

  // -------------------------------------------------------------------------
  // Environment / PWA
  // -------------------------------------------------------------------------

  initEnvironment(): void {
    this.loadLocalSettings();
    if (this.accentSource === 'system') {
      const systemAccent = probeSystemAccent();
      if (systemAccent) this.accent = systemAccent;
    }
    this.applyAppearance();
    this.schemeQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
    this.schemeQuery?.addEventListener?.('change', () => {
      if (this.theme === 'default') this.applyAppearance();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.accentSource === 'system') {
        const systemAccent = probeSystemAccent();
        if (systemAccent && systemAccent !== this.accent) {
          this.accent = systemAccent;
          this.applyAppearance();
        }
      }
    });
    this.online = navigator.onLine;
    window.addEventListener('online', () => {
      this.online = true;
      this.notify(t('k87'), 'info');
    });
    window.addEventListener('offline', () => {
      this.online = false;
      this.notify(t('k86'), 'info');
    });

    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    this.updateStandalone(standaloneQuery.matches);
    standaloneQuery.addEventListener?.('change', (event) => this.updateStandalone(event.matches));

    this.isIOS =
      /iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.installPrompt = event as BeforeInstallPromptEvent;
      this.canInstall = true;
    });
    window.addEventListener('appinstalled', () => {
      this.installPrompt = null;
      this.canInstall = false;
      this.standalone = true;
      this.notify(t('k302'), 'ok');
    });
    window.addEventListener('pagehide', () => {
      void this.persistNow();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        void this.persistNow();
        this.privateView = false;
        this.privateUnlocked = false;
      }
    });
  }

  private updateStandalone(fromMediaQuery: boolean): void {
    const iosStandalone = Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    this.standalone = fromMediaQuery || iosStandalone;
  }

  async promptInstall(): Promise<void> {
    const prompt = this.installPrompt;
    if (!prompt) return;
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch (error) {
    } finally {
      this.installPrompt = null;
      this.canInstall = false;
    }
  }

  setSwStatus(status: SwStatus): void {
    this.swStatus = status;
  }

  markOfflineReady(): void {
    this.offlineReady = true;
    if (this.swStatus !== 'error') this.swStatus = 'ready';
  }

  // -------------------------------------------------------------------------
  // Mutations
  // -------------------------------------------------------------------------
  queueAdd(url: string, title = '', tags = '', target: 'bookmark' | 'reading' = 'bookmark'): void {
    this.pendingAdd = { url, title, tags, target, nonce: (this.addDraftSeq += 1) };
  }


  addBookmark(
    url: string,
    title: string,
    tags: string[],
    options: ItemOptions = {},
  ): MutationResult {
    const result = this.mutate((core, opId, now) =>
      core.add_bookmark(opId, url, title, JSON.stringify(tags), now),
    );
    if (result.ok && result.id && (options.hidden || options.expiresAt)) {
      this.setItemMeta(result.id, {
        hidden: options.hidden === true,
        expiresAt: options.expiresAt ?? null,
      });
    }
    return result;
  }

  updateBookmark(id: string, url: string, title: string, tags: string[]): MutationResult {
    return this.mutate((core, opId, now) =>
      core.update_bookmark(opId, id, url, title, JSON.stringify(tags), now),
    );
  }

  deleteBookmark(id: string): MutationResult {
    const result = this.mutate((core, opId, now) => core.delete_bookmark(opId, id, now));
    if (result.ok) this.metaMap.delete(id);
    return result;
  }

  addReading(
    url: string,
    title: string,
    tags: string[] = [],
    options: ItemOptions = {},
  ): MutationResult {
    const result = this.mutate((core, opId, now) => core.add_reading(opId, url, title, now));
    if (result.ok && result.id) {
      const clean = cleanTags(tags);
      if (clean.length > 0 || options.hidden || options.expiresAt) {
        this.setItemMeta(result.id, {
          tags: clean,
          hidden: options.hidden === true,
          expiresAt: options.expiresAt ?? null,
        });
      }
    }
    return result;
  }

  completeReading(id: string): MutationResult {
    return this.mutate((core, opId, now) => core.complete_reading(opId, id, now));
  }

  reopenReading(id: string): MutationResult {
    return this.mutate((core, opId, now) => core.reopen_reading(opId, id, now));
  }

  deleteReading(id: string): MutationResult {
    const result = this.mutate((core, opId, now) => core.delete_reading(opId, id, now));
    if (result.ok) this.metaMap.delete(id);
    return result;
  }

  setReadingTags(id: string, tags: string[]): void {
    this.setItemMeta(id, { tags: cleanTags(tags) });
  }

  setHidden(id: string, hidden: boolean): void {
    this.setItemMeta(id, { hidden });
  }

  setExpiresAt(id: string, expiresAt: number | null): void {
    this.setItemMeta(id, { expiresAt });
  }

  setItemMeta(id: string, patch: ItemMeta): void {
    const current = this.meta[id] ?? {};
    const merged: ItemMeta = { ...current };
    if ('tags' in patch) {
      const tags = cleanTags(patch.tags);
      if (tags.length > 0) merged.tags = tags;
      else delete merged.tags;
    }
    if ('hidden' in patch) {
      if (patch.hidden === true) merged.hidden = true;
      else delete merged.hidden;
    }
    if ('expiresAt' in patch) {
      if (typeof patch.expiresAt === 'number' && Number.isFinite(patch.expiresAt) && patch.expiresAt > 0) {
        merged.expiresAt = Math.floor(patch.expiresAt);
      } else {
        delete merged.expiresAt;
      }
    }
    if (Object.keys(merged).length === 0) this.metaMap.delete(id);
    else this.metaMap.set(id, merged);
  }

  private mutate(
    action: (core: Core, opId: string, now: number) => string,
  ): MutationResult {
    if (!this.core) return { ok: false, error: t('k102') };
    try {
      const opJson = action(this.core, newId(), Date.now());
      const op = JSON.parse(opJson) as SyncOp;
      this.commitLocal(op);
      return { ok: true, id: op.target };
    } catch (error) {
      return { ok: false, error: coreErrorMessage(error) };
    }
  }

  private commitLocal(op: SyncOp): void {
    this.knownOpIds.add(op.id);
    this.opsMap.set(`${OP_PREFIX}${op.id}`, op);
    this.opCount = this.knownOpIds.size;
    this.snapshot = this.readSnapshot();
  }

  private readSnapshot(): Snapshot {
    return JSON.parse(this.core?.snapshot() ?? '{}') as Snapshot;
  }

  // -------------------------------------------------------------------------
  // Replication + persistence
  // -------------------------------------------------------------------------

  private attachReplication(): void {
    this.ydoc.on('update', (update: Uint8Array, origin: unknown) => {
      this.schedulePersist();
      if (origin !== REMOTE_ORIGIN) this.sync.broadcastUpdate(update);
    });

    this.metaMap.observe(() => {
      this.handleMetaChange();
    });

    this.hiddenTagsMap.observe(() => {
      this.hiddenTags = sanitizeHiddenTags(this.hiddenTagsMap.toJSON());
    });

    this.opsMap.observe((event) => {
      if (!this.core) return;
      const fresh: SyncOp[] = [];
      for (const key of event.keysChanged) {
        const op = this.opsMap.get(key);
        if (
          op &&
          typeof op === 'object' &&
          typeof op.id === 'string' &&
          typeof op.entity === 'string' &&
          !this.knownOpIds.has(op.id)
        ) {
          this.knownOpIds.add(op.id);
          fresh.push(op);
        }
      }
      if (fresh.length === 0) return;
      try {
        const snapshotJson = this.core.apply_ops(JSON.stringify(fresh));
        this.snapshot = JSON.parse(snapshotJson) as Snapshot;
        this.opCount = this.knownOpIds.size;
      } catch (error) {
        this.notify(t('k212'), 'error');
      }
    });
  }

  private handleMetaChange(): void {
    this.meta = sanitizeMetaMap(this.metaMap.toJSON());
    this.purgeExpired();
  }

  purgeExpired(): void {
    if (!this.initialized || !this.core) return;
    const now = Date.now();
    const expiredBookmarks = this.snapshot.bookmarks.filter((item) => {
      const expiresAt = this.meta[item.id]?.expiresAt;
      return typeof expiresAt === 'number' && expiresAt <= now;
    });
    const expiredReading = this.snapshot.reading.filter((item) => {
      const expiresAt = this.meta[item.id]?.expiresAt;
      return typeof expiresAt === 'number' && expiresAt <= now;
    });
    let removed = 0;
    for (const item of expiredBookmarks) {
      if (this.deleteBookmark(item.id).ok) removed += 1;
    }
    for (const item of expiredReading) {
      if (this.deleteReading(item.id).ok) removed += 1;
    }
    if (removed > 0) {
      this.notify(t('k63', { n: removed }), 'info');
    }
  }

  // -------------------------------------------------------------------------
  // Visibility, tags and statistics (hidden / expired items stay out of normal UI)
  // -------------------------------------------------------------------------

  isExpired(id: string, now = Date.now()): boolean {
    const expiresAt = this.meta[id]?.expiresAt;
    return typeof expiresAt === 'number' && expiresAt <= now;
  }

  isHidden(id: string): boolean {
    return this.meta[id]?.hidden === true;
  }

  bookmarkTags(id: string): string[] {
    const bookmark = this.snapshot.bookmarks.find((item) => item.id === id);
    return bookmark ? bookmark.tags : [];
  }

  readingTags(id: string): string[] {
    return this.meta[id]?.tags ?? [];
  }

  isTagHidden(tag: string): boolean {
    return this.hiddenTags[tag] === true;
  }

  setTagHidden(tag: string, hidden: boolean): void {
    const clean = cleanTags([tag])[0];
    if (!clean) return;
    if (hidden) this.hiddenTagsMap.set(clean, true);
    else this.hiddenTagsMap.delete(clean);
  }

  /** All tags on active items (normal + hidden items, excluding expired). */
  allTags(): string[] {
    return this.tagUsage(true).map(([tag]) => tag);
  }

  /**
   * Tag usage across normal and hidden items together. Hidden tags are
   * excluded unless includeHiddenTags is true (used by private view/settings).
   */
  tagUsage(includeHiddenTags = false): Array<[string, number]> {
    const now = Date.now();
    const counts = new Map<string, number>();
    const add = (tags: string[]): void => {
      for (const tag of tags) {
        if (!includeHiddenTags && this.isTagHidden(tag)) continue;
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    };
    for (const bookmark of this.snapshot.bookmarks) {
      if (this.isExpired(bookmark.id, now)) continue;
      add(bookmark.tags);
    }
    for (const item of this.snapshot.reading) {
      if (this.isExpired(item.id, now)) continue;
      add(this.meta[item.id]?.tags ?? []);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
  }

  availableTags(includeHiddenTags = false): string[] {
    return this.tagUsage(includeHiddenTags).map(([tag]) => tag);
  }

  get visibleStats(): Stats {
    const now = Date.now();
    let bookmarks = 0;
    let readingUnread = 0;
    let readingDone = 0;
    const tags = new Set<string>();
    for (const bookmark of this.snapshot.bookmarks) {
      if (this.isHidden(bookmark.id) || this.isExpired(bookmark.id, now)) continue;
      bookmarks += 1;
      for (const tag of bookmark.tags) if (!this.isTagHidden(tag)) tags.add(tag);
    }
    for (const item of this.snapshot.reading) {
      if (this.isHidden(item.id) || this.isExpired(item.id, now)) continue;
      if (item.completedAt === null) readingUnread += 1;
      else readingDone += 1;
      for (const tag of this.meta[item.id]?.tags ?? []) if (!this.isTagHidden(tag)) tags.add(tag);
    }
    return { bookmarks, readingUnread, readingDone, tags: tags.size };
  }

  // -------------------------------------------------------------------------
  // Local settings: theme, accent, link behavior, privacy gate
  // -------------------------------------------------------------------------

  private loadLocalSettings(): void {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StoredSettings;
        if (isThemeMode(parsed.theme)) {
          this.theme = parsed.theme;
        }
        if (typeof parsed.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.accent)) {
          this.accent = parsed.accent.toLowerCase();
        }
        if (parsed.accentSource === 'system' || parsed.accentSource === 'custom') {
          this.accentSource = parsed.accentSource;
        }
        if (parsed.linkMode === 'external' || parsed.linkMode === 'in-app') {
          this.linkMode = parsed.linkMode;
        }
        setLocale(parsed.language === 'en' ? 'en' : 'ja');
        if (parsed.designVersion !== 2) {
          // Migrate the old neon default to the neutral Chromium/Firefox-friendly blue.
          if (this.accent === '#00ff88') this.accent = DEFAULT_ACCENT;
          parsed.designVersion = 2;
          parsed.theme = this.theme;
          parsed.accent = this.accent;
          parsed.accentSource = this.accentSource;
          parsed.linkMode = this.linkMode;
          try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(parsed));
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // defaults stay
    }
    if (typeof document !== 'undefined') document.documentElement.lang = i18n.lang;
    try {
      const raw = localStorage.getItem(PRIVACY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PrivacyConfig;
        const next: PrivacyConfig = {};
        if (
          parsed.password &&
          typeof parsed.password.salt === 'string' &&
          typeof parsed.password.hash === 'string' &&
          Number.isInteger(parsed.password.iterations)
        ) {
          next.password = parsed.password;
        }
        if (parsed.biometric && typeof parsed.biometric.credentialId === 'string') {
          next.biometric = parsed.biometric;
        }
        this.privateConfig = next;
      }
    } catch {
      this.privateConfig = {};
    }
  }

  private saveLocalSettings(): void {
    try {
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({
          theme: this.theme,
          accent: this.accent,
          accentSource: this.accentSource,
          linkMode: this.linkMode,
          language: i18n.lang,
          designVersion: 2,
        }),
      );
    } catch {
      // ignore
    }
  }

  private savePrivacyConfig(): void {
    try {
      localStorage.setItem(PRIVACY_KEY, JSON.stringify(this.privateConfig));
    } catch {
      // ignore
    }
  }

  setTheme(theme: ThemeMode): void {
    this.theme = theme;
    this.saveLocalSettings();
    this.applyAppearance();
  }

  setAccent(accent: string): void {
    if (!/^#[0-9a-fA-F]{6}$/.test(accent)) return;
    this.accent = accent.toLowerCase();
    this.accentSource = 'custom';
    this.saveLocalSettings();
    this.applyAppearance();
  }

  useSystemAccent(): boolean {
    const color = probeSystemAccent();
    if (!color) return false;
    this.accent = color;
    this.accentSource = 'system';
    this.saveLocalSettings();
    this.applyAppearance();
    return true;
  }

  setLinkMode(mode: LinkMode): void {
    this.linkMode = mode;
    this.saveLocalSettings();
  }

  setLanguage(language: Language): void {
    setLocale(language);
    this.saveLocalSettings();
  }

  /** PWA only: external (default browser) unless the user explicitly opts into in-app. */
  get linkTarget(): '_blank' | '_self' {
    return this.standalone && this.linkMode === 'in-app' ? '_self' : '_blank';
  }

  /**
   * Android PWAs route target=_blank / direct browser intents through an in-app
   * Custom Tab (Chromium treats a same-package http(s) intent as navigation to
   * self). Hand the URL to the separate Link Opener bridge, which forwards it
   * to the user's default browser app. If the bridge is not installed, the
   * browser_fallback_url keeps links working inside the app.
   */
  externalBrowserIntent(url: string): string | null {
    if (this.linkMode !== 'external') return null;
    if (!/Android/i.test(navigator.userAgent)) return null;
    if (!/^https?:\/\//i.test(url)) return null;
    const encoded = encodeURIComponent(url);
    return `intent://open?url=${encoded}#Intent;scheme=neonmark-open;package=${LINK_OPENER_PACKAGE};action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=${encoded};end`;
  }

  applyAppearance(): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const systemLight = window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false;
    const resolved: ResolvedTheme =
      this.theme === 'default' ? (systemLight ? 'light' : 'dark') : this.theme;
    root.dataset.theme = resolved;
    root.dataset.themeMode = this.theme;
    const lightSurface = resolved === 'light';
    const palette = makeAccentPalette(this.accent, lightSurface);
    root.style.setProperty('--accent', palette.accent);
    root.style.setProperty('--accent-strong', palette.strong);
    root.style.setProperty('--accent-ink', palette.ink);
    root.style.setProperty('--accent-wash', `rgba(${palette.rgb}, ${lightSurface ? 0.1 : 0.08})`);
    root.style.setProperty('--accent-line', `rgba(${palette.rgb}, ${lightSurface ? 0.5 : 0.42})`);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute(
        'content',
        resolved === 'black' ? '#000000' : resolved === 'light' ? '#f6f7f9' : '#141517',
      );
    }
  }

  get hasPrivacyPassword(): boolean {
    return Boolean(this.privateConfig.password);
  }

  get hasPrivacyBiometric(): boolean {
    return Boolean(this.privateConfig.biometric);
  }

  get hasPrivacyProtection(): boolean {
    return this.hasPrivacyPassword || this.hasPrivacyBiometric;
  }

  async setPrivacyPassword(password: string | null): Promise<boolean> {
    if (password === null) {
      const next = { ...this.privateConfig };
      delete next.password;
      this.privateConfig = next;
      this.savePrivacyConfig();
      return true;
    }
    if (password.length < 4) return false;
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await pbkdf2Hash(password, salt, PBKDF2_ITERATIONS);
    this.privateConfig = {
      ...this.privateConfig,
      password: { salt: b64url(salt), hash, iterations: PBKDF2_ITERATIONS },
    };
    this.savePrivacyConfig();
    return true;
  }

  async verifyPrivacyPassword(password: string): Promise<boolean> {
    const config = this.privateConfig.password;
    if (!config) return true;
    try {
      const hash = await pbkdf2Hash(password, fromB64url(config.salt), config.iterations);
      return hash === config.hash;
    } catch {
      return false;
    }
  }

  async enablePrivacyBiometric(): Promise<boolean> {
    if (typeof window === 'undefined' || !('PublicKeyCredential' in window) || !navigator.credentials) {
      return false;
    }
    try {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userId = crypto.getRandomValues(new Uint8Array(16));
      const credential = (await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: 'BABEL NEST', id: location.hostname },
          user: { id: userId, name: 'neonmark-local', displayName: 'BABEL NEST' },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          authenticatorSelection: {
            authenticatorAttachment: 'platform',
            userVerification: 'required',
            residentKey: 'preferred',
          },
          timeout: 60_000,
        },
      })) as PublicKeyCredential | null;
      if (!credential) return false;
      this.privateConfig = {
        ...this.privateConfig,
        biometric: { credentialId: b64url(new Uint8Array(credential.rawId)) },
      };
      this.savePrivacyConfig();
      return true;
    } catch {
      return false;
    }
  }

  disablePrivacyBiometric(): void {
    const next = { ...this.privateConfig };
    delete next.biometric;
    this.privateConfig = next;
    this.savePrivacyConfig();
  }

  async unlockPrivateWithPassword(password: string): Promise<boolean> {
    const ok = await this.verifyPrivacyPassword(password);
    if (ok) this.privateUnlocked = true;
    return ok;
  }

  async unlockPrivateWithBiometric(): Promise<boolean> {
    const config = this.privateConfig.biometric;
    if (!config || !navigator.credentials) return false;
    try {
      const credential = await navigator.credentials.get({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          rpId: location.hostname,
          allowCredentials: [
            { type: 'public-key', id: fromB64url(config.credentialId) as unknown as BufferSource },
          ],
          userVerification: 'required',
          timeout: 60_000,
        },
      });
      if (!credential) return false;
      this.privateUnlocked = true;
      return true;
    } catch {
      return false;
    }
  }

  openPrivateView(): void {
    if (this.hasPrivacyProtection && !this.privateUnlocked) return;
    this.privateUnlocked = true;
    this.privateView = true;
  }

  lockPrivateView(): void {
    this.privateView = false;
    this.privateUnlocked = false;
  }

  private schedulePersist(): void {
    if (!this.initialized || !this.storageAvailable || this.persistQueued) return;
    this.persistQueued = true;
    queueMicrotask(() => {
      this.persistQueued = false;
      void this.persistNow();
    });
  }

  private async persistNow(silent = false): Promise<boolean> {
    if (!this.initialized || !this.storageAvailable) return false;
    try {
      const update = Y.encodeStateAsUpdate(this.ydoc);
      await saveDocUpdate(update);
      this.docBytes = update.byteLength;
      this.lastSavedAt = Date.now();
      if (!this.storageOk) this.storageOk = true;
      return true;
    } catch (error) {
      if (!silent && this.storageOk) {
        this.storageOk = false;
        this.notify(t('k191'), 'error', 5000);
      }
      return false;
    }
  }

  private loadDeviceId(): string {
    try {
      const existing = localStorage.getItem(DEVICE_KEY);
      if (existing && /^[A-Za-z0-9._:-]{1,64}$/.test(existing)) return existing;
    } catch {
      // localStorage can be blocked by privacy settings.
    }
    const created = newId();
    try {
      localStorage.setItem(DEVICE_KEY, created);
    } catch {
      // Device id simply stays in-memory.
    }
    return created;
  }

  /** Hidden factory reset: remove all local Babel Nest data/settings and reload. */
  async factoryReset(): Promise<void> {
    this.initialized = false;
    this.storageAvailable = false;
    await this.sync.eraseRemote();
    this.sync.halt();
    if (this.expiryTimer) {
      clearInterval(this.expiryTimer);
      this.expiryTimer = undefined;
    }
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('neonmark.')) localStorage.removeItem(key);
      }
    } catch {
      // ignore
    }
    try {
      sessionStorage.removeItem('neonmark.reset.done');
    } catch {
      // ignore
    }
    await wipeLocalDatabase();
    location.reload();
  }

  openShare(url: string, title: string): void {
    this.clearToasts();
    this.shareTarget = { url, title };
  }

  closeShare(): void {
    this.shareTarget = null;
  }

  // -------------------------------------------------------------------------
  // Toasts
  // -------------------------------------------------------------------------

  notify(message: string, tone: ToastTone = 'ok', duration = 3400): void {
    const id = (this.toastSeq += 1);
    if (this.toasts.length >= 3) {
      const oldest = this.toasts[0];
      if (oldest) this.dismissToast(oldest.id);
    }
    this.toasts = [...this.toasts, { id, message, tone }];
    const timer = setTimeout(() => this.dismissToast(id), duration);
    this.toastTimers.set(id, timer);
  }

  dismissToast(id: number): void {
    const timer = this.toastTimers.get(id);
    if (timer) clearTimeout(timer);
    this.toastTimers.delete(id);
    this.toasts = this.toasts.filter((toast) => toast.id !== id);
  }

  clearToasts(): void {
    for (const timer of this.toastTimers.values()) clearTimeout(timer);
    this.toastTimers.clear();
    this.toasts = [];
  }
}

export const app = new AppStore();
