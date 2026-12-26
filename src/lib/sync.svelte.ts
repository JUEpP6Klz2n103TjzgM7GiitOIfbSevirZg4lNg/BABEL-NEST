import { mergeUpdates } from 'yjs';
import { loadPendingUpdates, savePendingUpdates } from './db';
import {
  claimInvite,
  createInviteBundle,
  type InviteBundle,
  type ParsedInvite,
} from './invite';

export type SyncStatus = 'idle' | 'online' | 'offline' | 'error';

export interface SyncCallbacks {
  getFullUpdate: () => Uint8Array;
  onRemoteUpdate: (update: Uint8Array) => void;
  persistLocal: () => Promise<boolean>;
  loadCommittedCursor: () => Promise<number>;
  saveCommittedCursor: (cursor: number) => Promise<boolean>;
}

interface SyncRecord {
  key: string;
  cursor: number;
}

interface DerivedKeys {
  groupId: string;
  token: string;
  key: CryptoKey;
}

class SyncFatalError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const STORAGE_KEY = 'neonmark.sync.v1';
const API_PATH = '/api/sync';
const CODE_RE = /^[A-Za-z0-9_-]{43}$/;
const textEncoder = new TextEncoder();

function bs(data: Uint8Array): BufferSource {
  return data as unknown as BufferSource;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a);
  out.set(b, a.byteLength);
  return out;
}

function b64url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromB64url(text: string): Uint8Array {
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(normalized + '='.repeat((4 - (normalized.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Derive independent capabilities from the 256-bit sync key. */
async function deriveKeys(code: string): Promise<DerivedKeys> {
  let raw: Uint8Array;
  try {
    raw = fromB64url(code);
  } catch {
    throw new Error('INVALID_KEY');
  }
  if (raw.byteLength !== 32) throw new Error('INVALID_KEY');
  const digest = async (data: Uint8Array): Promise<Uint8Array> =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', bs(data)));
  const tokenBytes = await digest(concatBytes(textEncoder.encode('NEONMARK-AUTH-v1\n'), raw));
  const token = b64url(tokenBytes);
  // The server hashes the bearer token; that hash is also the Durable Object
  // name, so only the holder of the sync key can address the group. There is
  // no first-write "claim" state that an observer of the group id could squat.
  const groupBytes = await digest(textEncoder.encode(token));
  const encryption = await digest(concatBytes(textEncoder.encode('NEONMARK-ENC-v1\n'), raw));
  const key = await crypto.subtle.importKey('raw', bs(encryption), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
  return { groupId: b64url(groupBytes), token, key };
}

async function encryptUpdate(key: CryptoKey, update: Uint8Array): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bs(iv) }, key, bs(update)),
  );
  return b64url(concatBytes(iv, cipher));
}

async function decryptUpdate(key: CryptoKey, payload: string): Promise<Uint8Array> {
  const bytes = fromB64url(payload);
  if (bytes.byteLength < 28) throw new Error('BAD_PAYLOAD');
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bs(bytes.subarray(0, 12)) },
      key,
      bs(bytes.subarray(12)),
    ),
  );
}

/**
 * Encrypted real-time + store-and-forward sync over Cloudflare Durable Objects.
 *
 * - One 256-bit sync key is created once and shared as a QR / link / code.
 * - Cloudflare stores only AES-GCM ciphertext updates and cannot read content.
 * - Local Yjs updates are queued in IndexedDB before they are sent, so edits
 *   made offline or while the other device is closed are replayed later.
 * - A long-poll loop delivers updates live when both devices are open and
 *   replays everything since the local cursor when a device opens later.
 * - The group configuration (key + cursor) persists locally until the user
 *   explicitly disconnects.
 */
export class SyncManager {
  status = $state<SyncStatus>('idle');
  keyCode = $state<string | null>(null);
  groupId = $state<string | null>(null);
  groupLabel = $state<string | null>(null);
  lastSyncAt = $state<number | null>(null);
  errorMessage = $state<string | null>(null);
  pendingCount = $state(0);

  private record: SyncRecord | null = null;
  private keys: DerivedKeys | null = null;
  private pending: Uint8Array[] = [];
  private pendingSave: Promise<void> = Promise.resolve();
  private flushPromise: Promise<void> | null = null;
  private flushAbort: AbortController | null = null;
  private loopToken = 0;
  private initToken = 0;
  private initLoading = false;
  private staged: Uint8Array[] = [];
  private retryMs = 1000;
  private abort: AbortController | null = null;
  private callbacks: SyncCallbacks;

  constructor(callbacks: SyncCallbacks) {
    this.callbacks = callbacks;
  }

  async init(): Promise<void> {
    let record: SyncRecord | null = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SyncRecord>;
        if (
          typeof parsed.key === 'string' &&
          CODE_RE.test(parsed.key) &&
          typeof parsed.cursor === 'number' &&
          Number.isFinite(parsed.cursor)
        ) {
          record = { key: parsed.key, cursor: Math.max(0, Math.floor(parsed.cursor)) };
        }
      }
    } catch {
      // localStorage unavailable: sync starts unconfigured.
    }

    window.addEventListener('online', () => {
      if (this.record && this.status !== 'error') this.restartLoop();
    });
    window.addEventListener('offline', () => {
      if (this.record && this.status !== 'error') {
        this.status = 'offline';
        this.errorMessage = 'オフラインです。復帰時に自動同期します。';
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (
        document.visibilityState === 'visible' &&
        this.record &&
        this.status !== 'error'
      ) {
        this.restartLoop();
      }
    });

    if (!record) {
      this.status = 'idle';
      return;
    }

    const token = (this.initToken += 1);
    // Local edits made while keys derive and IndexedDB opens are staged and
    // appended to the restored durable outbox.
    this.initLoading = true;
    let keys: DerivedKeys;
    try {
      keys = await deriveKeys(record.key);
    } catch {
      this.initLoading = false;
      this.clearLocalState();
      return;
    }
    if (token !== this.initToken) return;

    let loaded: Uint8Array[] = [];
    try {
      loaded = await loadPendingUpdates();
    } catch {
      loaded = [];
    }
    if (token !== this.initToken) return;
    let committedCursor = 0;
    try {
      committedCursor = await this.callbacks.loadCommittedCursor();
    } catch {
      committedCursor = 0;
    }
    if (token !== this.initToken) return;
    // The durable cursor is committed only after the Yjs snapshot containing
    // those updates has been written to IndexedDB. Clamp localStorage to it so
    // a crash/close cannot leave the cursor ahead of the actual data. Existing
    // installs without a committed marker start from 0 once and refetch.
    record.cursor = Math.min(record.cursor, Math.max(0, Math.floor(committedCursor)));
    this.initLoading = false;
    const staged = this.staged;
    this.staged = [];
    this.record = record;
    this.keys = keys;
    this.keyCode = record.key;
    this.groupId = keys.groupId;
    this.groupLabel = keys.groupId.slice(0, 6).toUpperCase();
    this.pending = [...loaded, ...staged];
    this.pendingCount = this.pending.length;
    if (staged.length > 0) this.persistPending();
    this.startLoop();
  }

  async createGroup(): Promise<void> {
    const code = b64url(crypto.getRandomValues(new Uint8Array(32)));
    await this.install(code);
  }

  /** Register a fresh one-time invite with the Durable Object. */
  async createInvite(ttlSeconds: number): Promise<InviteBundle> {
    if (!this.keys || !this.record) throw new Error('NO_GROUP');
    const bundle = await createInviteBundle(this.keys.groupId, this.record.key, ttlSeconds);
    const keys = this.keys;
    const response = await fetch(
      `${API_PATH}/${encodeURIComponent(keys.groupId)}/invite`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${keys.token}`,
        },
        body: JSON.stringify({
          inviteId: bundle.inviteId,
          verifier: bundle.verifier,
          wrappedKey: bundle.wrappedKey,
          ttlSeconds,
        }),
        cache: 'no-store',
        credentials: 'same-origin',
      },
    );
    if (!response.ok) throw new Error(`invite_http_${response.status}`);
    const data = (await response.json()) as { expiresAt?: unknown };
    const expiresAt = typeof data.expiresAt === 'number' ? data.expiresAt : Date.now() + ttlSeconds * 1000;
    return { ...bundle, expiresAt };
  }

  /** Check whether the active invite is still usable (expired / consumed / replaced). */
  async inviteStatus(inviteId: string): Promise<{ active: boolean; reason?: string; expiresAt?: number }> {
    if (!this.keys) throw new Error('NO_GROUP');
    const response = await fetch(
      `${API_PATH}/${encodeURIComponent(this.keys.groupId)}/invite?inviteId=${encodeURIComponent(inviteId)}`,
      {
        headers: { Accept: 'application/json', Authorization: `Bearer ${this.keys.token}` },
        cache: 'no-store',
        credentials: 'same-origin',
      },
    );
    if (!response.ok) throw new Error(`invite_http_${response.status}`);
    return (await response.json()) as { active: boolean; reason?: string; expiresAt?: number };
  }

  /** Claim a one-time invite and install the recovered group key. */
  async joinWithInvite(invite: ParsedInvite, otp: string): Promise<void> {
    const result = await claimInvite(invite, otp);
    await this.install(result.keyCode);
  }

  /** Best-effort deletion of the encrypted sync log on the server. */
  async eraseRemote(): Promise<void> {
    const keys = this.keys;
    if (!keys) return;
    try {
      await fetch(`${API_PATH}/${encodeURIComponent(keys.groupId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${keys.token}` },
        cache: 'no-store',
        credentials: 'same-origin',
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      // Offline / timeout: local factory reset still proceeds.
    }
  }

  /** Stop sync immediately without persisting anything (used before a factory reset). */
  halt(): void {
    this.stopLoop();
    this.initToken += 1;
    this.initLoading = false;
    this.staged = [];
    this.record = null;
    this.keys = null;
    this.keyCode = null;
    this.groupId = null;
    this.groupLabel = null;
    this.pending = [];
    this.pendingCount = 0;
    this.status = 'idle';
    this.errorMessage = null;
  }

  disconnect(): void {
    this.stopLoop();
    this.initToken += 1;
    this.initLoading = false;
    this.staged = [];
    this.clearLocalState();
  }

  /** Called by the store for each local Yjs update. */
  broadcastUpdate(update: Uint8Array): void {
    if (this.initLoading) {
      this.staged.push(update.slice());
      return;
    }
    if (!this.record || !this.keys || this.status === 'error') return;
    const record = this.record;
    const keys = this.keys;
    this.pending.push(update.slice());
    this.pendingCount = this.pending.length;
    this.persistPending();
    void this.flushPending().catch((error) => {
      if (this.record === record && this.keys === keys) this.handleError(error);
    });
  }

  private async install(code: string): Promise<void> {
    // Derive first so a crypto failure never tears down an existing group.
    const keys = await deriveKeys(code);
    this.stopLoop();
    this.initToken += 1;
    this.initLoading = false;
    this.staged = [];
    this.record = { key: code, cursor: 0 };
    this.keys = keys;
    this.keyCode = code;
    this.groupId = keys.groupId;
    this.groupLabel = keys.groupId.slice(0, 6).toUpperCase();
    this.lastSyncAt = null;
    this.errorMessage = null;
    this.status = navigator.onLine === false ? 'offline' : 'online';
    this.persistRecord();
    // Upload the current local document once so existing data reaches the group.
    this.pending = [new Uint8Array(this.callbacks.getFullUpdate())];
    this.pendingCount = 1;
    this.persistPending();
    this.startLoop();
  }

  private clearLocalState(): void {
    this.abort?.abort();
    this.abort = null;
    this.record = null;
    this.keys = null;
    this.keyCode = null;
    this.groupId = null;
    this.groupLabel = null;
    this.lastSyncAt = null;
    this.errorMessage = null;
    this.pending = [];
    this.pendingCount = 0;
    this.status = 'idle';
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Storage may be unavailable in private modes; state is still cleared.
    }
    this.persistPending();
  }

  private persistRecord(): void {
    try {
      if (this.record) localStorage.setItem(STORAGE_KEY, JSON.stringify(this.record));
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Sync state stays in memory when storage is unavailable.
    }
  }

  private persistPending(): void {
    const snapshot = this.pending.map((update) => update.slice());
    this.pendingSave = this.pendingSave
      .catch(() => undefined)
      .then(() => savePendingUpdates(snapshot))
      .catch(() => undefined);
  }

  private stopLoop(): void {
    this.loopToken += 1;
    this.abort?.abort();
    this.abort = null;
    this.flushAbort?.abort();
    this.flushAbort = null;
    // Detach the old flush promise so a new group/loop never awaits it.
    this.flushPromise = null;
  }

  private startLoop(): void {
    if (!this.record || !this.keys) return;
    this.stopLoop();
    const controller = new AbortController();
    this.abort = controller;
    const token = this.loopToken;
    this.retryMs = 1000;
    this.status = navigator.onLine === false ? 'offline' : 'online';
    this.errorMessage = null;
    void this.runLoop(token, controller.signal);
  }

  private restartLoop(): void {
    if (!this.record || !this.keys) return;
    this.startLoop();
  }

  /** Push all queued local updates, merging the current batch into one record. */
  private flushPending(): Promise<void> {
    if (this.flushPromise) return this.flushPromise;
    if (!this.record || !this.keys) return Promise.resolve();
    const record = this.record;
    const keys = this.keys;
    const controller = new AbortController();
    this.flushAbort = controller;
    const promise = (async () => {
      // Yield once so this promise is assigned to flushPromise before the
      // finally block can run when the queue is empty.
      await Promise.resolve();
      try {
        while (
          this.record === record &&
          this.keys === keys &&
          this.pending.length > 0 &&
          !controller.signal.aborted
        ) {
          const batch = this.pending.slice();
          const merged = batch.length === 1 ? batch[0] : mergeUpdates(batch);
          const payload = await encryptUpdate(keys.key, merged);
          let response: Response;
          try {
            response = await fetch(`${API_PATH}/${encodeURIComponent(keys.groupId)}/push`, {
              method: 'POST',
              headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                Authorization: `Bearer ${keys.token}`,
              },
              body: JSON.stringify({ payload }),
              cache: 'no-store',
              credentials: 'same-origin',
              signal: controller.signal,
            });
          } catch (error) {
            if (controller.signal.aborted) return;
            throw error;
          }
          if (controller.signal.aborted) return;
          if (response.status === 401 || response.status === 404) {
            throw new SyncFatalError('SYNC_AUTH');
          }
          if (response.status === 507) throw new SyncFatalError('SYNC_FULL');
          if (response.status === 413) throw new SyncFatalError('SYNC_TOO_LARGE');
          if (response.status === 400) throw new SyncFatalError('SYNC_REJECTED');
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          if (this.record !== record || this.keys !== keys) return;
          this.pending.splice(0, batch.length);
          this.pendingCount = this.pending.length;
          this.persistPending();
        }
      } finally {
        if (this.flushAbort === controller) {
          this.flushAbort = null;
          this.flushPromise = null;
        }
      }
    })();
    this.flushPromise = promise;
    return promise;
  }

  private async pullOnce(signal: AbortSignal): Promise<{ updates: Array<{ seq: number; payload: string }>; seq: number }> {
    if (!this.record || !this.keys) return { updates: [], seq: 0 };
    let response: Response;
    try {
      response = await fetch(
        `${API_PATH}/${encodeURIComponent(this.keys.groupId)}/pull?since=${this.record.cursor}&wait=1`,
        {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${this.keys.token}`,
          },
          cache: 'no-store',
          credentials: 'same-origin',
          signal,
        },
      );
    } catch (error) {
      if (signal.aborted) return { updates: [], seq: 0 };
      throw error;
    }
    if (signal.aborted) return { updates: [], seq: 0 };
    if (response.status === 401 || response.status === 404) {
      throw new SyncFatalError('SYNC_AUTH');
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as { updates?: unknown; seq?: unknown };
    const updates: Array<{ seq: number; payload: string }> = [];
    if (Array.isArray(data.updates)) {
      for (const item of data.updates) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as { seq?: unknown }).seq === 'number' &&
          typeof (item as { payload?: unknown }).payload === 'string'
        ) {
          const record = item as { seq: number; payload: string };
          if (Number.isInteger(record.seq) && record.seq > 0) updates.push(record);
        }
      }
    }
    return { updates, seq: typeof data.seq === 'number' ? data.seq : 0 };
  }

  private async runLoop(token: number, signal: AbortSignal): Promise<void> {
    while (token === this.loopToken && this.record && this.keys) {
      try {
        await this.flushPending();
        if (token !== this.loopToken) return;
        const { updates, seq } = await this.pullOnce(signal);
        if (token !== this.loopToken || !this.record || !this.keys) return;
        if (signal.aborted) return;
        if (seq < this.record.cursor) {
          // The server log is behind our local cursor (e.g. rebuilt storage):
          // restart from seq 0 instead of waiting forever for a future seq.
          this.record.cursor = 0;
          continue;
        }
        this.status = 'online';
        this.errorMessage = null;
        this.retryMs = 1000;
        this.lastSyncAt = Date.now();
        if (updates.length > 0) {
          for (const item of updates) {
            let update: Uint8Array;
            try {
              update = await decryptUpdate(this.keys.key, item.payload);
            } catch {
              throw new SyncFatalError('SYNC_DECRYPT');
            }
            if (token !== this.loopToken || !this.record) return;
            this.callbacks.onRemoteUpdate(update);
            this.record.cursor = Math.max(this.record.cursor, item.seq);
          }
          const cursor = this.record.cursor;
          // Persist the document first; only then advance the durable cursor.
          const persisted = await this.callbacks.persistLocal().catch(() => false);
          if (token !== this.loopToken || !this.record) return;
          if (persisted) {
            const committed = await this.callbacks.saveCommittedCursor(cursor).catch(() => false);
            if (token !== this.loopToken || !this.record) return;
            if (committed) this.persistRecord();
          }
        }
      } catch (error) {
        if (token !== this.loopToken) return;
        this.handleError(error);
        if (this.status === 'error') return;
        await sleep(this.retryMs);
        if (token !== this.loopToken) return;
        this.retryMs = Math.min(this.retryMs * 2, 8000);
      }
    }
  }

  private handleError(error: unknown): void {
    if (error instanceof SyncFatalError) {
      this.status = 'error';
      this.errorMessage =
        error.code === 'SYNC_FULL'
          ? '同期ログの上限です。解除して再設定してください。'
          : error.code === 'SYNC_DECRYPT'
            ? '同期データを復号できませんでした。'
            : error.code === 'SYNC_TOO_LARGE' || error.code === 'SYNC_REJECTED'
              ? 'データが大きすぎるか拒否されました。'
              : '同期キーが無効か利用できません。解除して再設定してください。';
      this.stopLoop();
      return;
    }
    this.status = 'offline';
    this.errorMessage =
      navigator.onLine === false
        ? 'オフラインです。復帰時に自動同期します。'
        : 'サーバーに接続できません。再試行中です。';
  }
}
