export interface Bookmark {
  id: string;
  url: string;
  title: string;
  tags: string[];
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
  deleted: boolean;
}

export interface ReadingItem {
  id: string;
  url: string;
  title: string;
  addedAt: number;
  completedAt: number | null;
  updatedAt: number;
  updatedBy: string;
  deleted: boolean;
}

export interface Stats {
  bookmarks: number;
  readingUnread: number;
  readingDone: number;
  tags: number;
}

export interface Snapshot {
  bookmarks: Bookmark[];
  reading: ReadingItem[];
  stats: Stats;
}

/**
 * Immutable operation produced by the Rust core and stored 1:1 in the Yjs op log.
 * The same shape is accepted from untrusted peers and re-validated in Rust.
 */
export interface SyncOp {
  id: string;
  ts: number;
  by: string;
  entity: 'bookmark' | 'reading';
  target: string;
  bookmark?: Bookmark;
  reading?: ReadingItem;
}

export interface ItemMeta {
  /** Reading-list tags (bookmark tags live in the Rust core record). */
  tags?: string[];
  hidden?: boolean;
  /** Epoch milliseconds at which the item is automatically erased. */
  expiresAt?: number | null;
}

export interface ItemOptions {
  hidden?: boolean;
  expiresAt?: number | null;
}

export interface AddDraft {
  url: string;
  title: string;
  tags: string;
  target: 'bookmark' | 'reading';
  nonce: number;
}

export interface MutationResult {
  ok: boolean;
  error?: string;
  id?: string;
}

export type ToastTone = 'ok' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}

export function emptySnapshot(): Snapshot {
  return {
    bookmarks: [],
    reading: [],
    stats: { bookmarks: 0, readingUnread: 0, readingDone: 0, tags: 0 },
  };
}
