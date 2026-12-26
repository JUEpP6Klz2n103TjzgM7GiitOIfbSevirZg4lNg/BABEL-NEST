const api = globalThis.browser ?? globalThis.chrome;
const DEFAULT_APP_URL = 'https://neonmark.0146828345034550217931361949287.workers.dev';
const TAGS_TTL = 5 * 60 * 1000;

const form = document.getElementById('form');
const urlInput = document.getElementById('url');
const titleInput = document.getElementById('title');
const tagsInput = document.getElementById('tags');
const chipsBox = document.getElementById('tag-chips');
const tagsStatus = document.getElementById('tags-status');
const appUrlInput = document.getElementById('app-url');
const errorNode = document.getElementById('error');
const statusNode = document.getElementById('status');
const hiddenInput = document.getElementById('hidden');
const expiresInput = document.getElementById('expires');
const submitButton = document.getElementById('submit');
const languageSelect = document.getElementById('language');

let knownTags = [];
let appBase = DEFAULT_APP_URL;

const I18N = {
  ja: {
    urlLabel: 'URL',
    titleLabel: 'タイトル',
    tagsLabel: 'タグ（カンマ・読点区切り）',
    tagsPlaceholder: 'later、デザイン、ＡＢＣ',
    existingTagsLabel: '既存のタグ',
    targetLabel: '保存先',
    targetBookmark: 'ブックマーク',
    targetReading: 'リーディング',
    hidden: '非表示',
    autoDelete: '自動消去',
    expiryNone: 'なし',
    expiry1: '1分',
    expiry5: '5分',
    expiry30: '30分',
    expiry60: '1時間',
    expiry360: '6時間',
    expiry1440: '24時間',
    expiry10080: '7日',
    expiry43200: '30日',
    submit: 'BABEL NESTに追加',
    connectionSettings: '接続先設定',
    appUrlLabel: 'BABEL NESTのURL',
    languageLabel: '言語',
    appUrlHint: '独自ドメインで運用している場合のみ変更してください。',
    loading: '（読み込み中）',
    noTags: 'なし',
    invalidBase: '接続先URLが正しくありません。',
    invalidUrl: 'http(s) URLを入力してください。',
    permission: '接続先へのアクセス権限が必要です。',
    saving: '保存しています...',
    saved: '保存しました',
    saveFailed: '保存できませんでした。BABEL NESTを開いて接続状態を確認してください。',
  },
  en: {
    urlLabel: 'URL',
    titleLabel: 'Title',
    tagsLabel: 'Tags (comma or 、 separated)',
    tagsPlaceholder: 'later, design, ABC',
    existingTagsLabel: 'Existing tags',
    targetLabel: 'Save to',
    targetBookmark: 'Bookmark',
    targetReading: 'Reading',
    hidden: 'Hidden',
    autoDelete: 'Auto-delete',
    expiryNone: 'None',
    expiry1: '1 min',
    expiry5: '5 min',
    expiry30: '30 min',
    expiry60: '1 hr',
    expiry360: '6 hr',
    expiry1440: '24 hr',
    expiry10080: '7 days',
    expiry43200: '30 days',
    submit: 'Add to BABEL NEST',
    connectionSettings: 'Connection settings',
    appUrlLabel: 'BABEL NEST URL',
    languageLabel: 'Language',
    appUrlHint: 'Only change this if you use a custom domain.',
    loading: '(loading)',
    noTags: 'None',
    invalidBase: 'Invalid app URL.',
    invalidUrl: 'Enter an http(s) URL.',
    permission: 'Permission to access the app URL is required.',
    saving: 'Saving...',
    saved: 'Saved',
    saveFailed: 'Could not save. Open BABEL NEST and check the connection.',
  },
};

let language = 'ja';

function tr(key, vars) {
  let text = (I18N[language] ?? I18N.ja)[key] ?? I18N.ja[key] ?? key;
  if (vars) {
    for (const name in vars) text = text.replaceAll(`{${name}}`, String(vars[name]));
  }
  return text;
}

function applyLanguage(next) {
  language = next === 'en' ? 'en' : 'ja';
  document.documentElement.lang = language;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = tr(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) {
    el.setAttribute('placeholder', tr(el.dataset.i18nPlaceholder));
  }
  for (const el of document.querySelectorAll('[data-i18n-aria]')) {
    el.setAttribute('aria-label', tr(el.dataset.i18nAria));
  }
  chipsBox.dataset.empty = tr('noTags');
  languageSelect.value = language;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeBase(raw) {
  try {
    const url = new URL(String(raw).trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

function splitTags(value) {
  const seen = new Set();
  const out = [];
  for (const part of String(value || '').normalize('NFKC').split(/[,\u3001]/)) {
    const tag = part.trim().replace(/^#+/, '').toLowerCase();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
  }
  return out;
}

function showError(message) {
  errorNode.textContent = message;
  errorNode.hidden = !message;
}

function showStatus(message) {
  statusNode.textContent = message;
  statusNode.hidden = !message;
}

function syncChipState() {
  const active = new Set(splitTags(tagsInput.value));
  for (const chip of chipsBox.querySelectorAll('.chip')) {
    chip.classList.toggle('is-active', active.has(chip.dataset.tag));
  }
}

function renderChips() {
  chipsBox.textContent = '';
  for (const tag of knownTags.slice(0, 60)) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.dataset.tag = tag;
    chip.textContent = `#${tag}`;
    chip.addEventListener('click', () => {
      const current = splitTags(tagsInput.value);
      const next = current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag].slice(0, 8);
      tagsInput.value = next.join(', ');
      syncChipState();
    });
    chipsBox.appendChild(chip);
  }
  syncChipState();
}

async function withHiddenTab(hash, dataKey, timeout = 12000) {
  const destination = new URL(appBase);
  destination.hash = hash;
  const tab = await api.tabs.create({ url: destination.href, active: false });
  try {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      await sleep(180);
      try {
        const [result] = await api.scripting.executeScript({
          target: { tabId: tab.id },
          func: (key) => document.documentElement.dataset[key] || '',
          args: [dataKey],
        });
        if (result && typeof result.result === 'string' && result.result) return result.result;
      } catch {
        // Tab may still be loading; retry until timeout.
      }
    }
    return '';
  } finally {
    await api.tabs.remove(tab.id).catch(() => {});
  }
}

async function refreshTags(force) {
  const saved = await api.storage.local.get({ knownTags: [], tagsAt: 0, appUrl: DEFAULT_APP_URL });
  knownTags = Array.isArray(saved.knownTags)
    ? [...new Set(saved.knownTags.filter((tag) => typeof tag === 'string').flatMap((tag) => splitTags(tag)))].slice(0, 120)
    : [];
  renderChips();
  if (!force && Date.now() - Number(saved.tagsAt || 0) < TAGS_TTL) return;
  tagsStatus.textContent = tr('loading');
  try {
    const raw = await withHiddenTab('tags', 'tags', 9000);
    const tags = raw ? JSON.parse(raw) : [];
    if (Array.isArray(tags)) {
      knownTags = [...new Set(tags.filter((tag) => typeof tag === 'string').flatMap((tag) => splitTags(tag)))].slice(0, 120);
      await api.storage.local.set({ knownTags, tagsAt: Date.now() });
      renderChips();
    }
  } catch {
    // Existing tag suggestions are optional; keep the cached list on failure.
  } finally {
    tagsStatus.textContent = '';
  }
}

async function ensurePermission(base) {
  const origin = `${new URL(base).origin}/*`;
  try {
    // Firefox requires permissions.request() to run directly from the user gesture.
    // When the origin is already granted this resolves true without a prompt.
    return await api.permissions.request({ origins: [origin] });
  } catch {
    try {
      return await api.permissions.contains({ origins: [origin] });
    } catch {
      return false;
    }
  }
}

async function init() {
  const saved = await api.storage.local.get({ appUrl: DEFAULT_APP_URL, language: 'ja' });
  applyLanguage(saved.language);
  appBase = normalizeBase(saved.appUrl) || DEFAULT_APP_URL;
  appUrlInput.value = appBase;
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    if (tab && typeof tab.url === 'string') urlInput.value = tab.url;
    if (tab && typeof tab.title === 'string') titleInput.value = tab.title;
  } catch {
    // activeTab is unavailable on restricted browser pages; the fields stay editable.
  }
  renderChips();
  void refreshTags(false);
  urlInput.focus();
}

appUrlInput.addEventListener('change', async () => {
  const base = normalizeBase(appUrlInput.value);
  if (!base) {
    showError(tr('invalidBase'));
    return;
  }
  showError('');
  appBase = base;
  appUrlInput.value = base;
  await api.storage.local.set({ appUrl: base });
  void refreshTags(true);
});

tagsInput.addEventListener('input', syncChipState);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('');
  showStatus('');
  const url = urlInput.value.trim();
  if (!/^https?:\/\//i.test(url)) {
    showError(tr('invalidUrl'));
    urlInput.focus();
    return;
  }
  const base = normalizeBase(appUrlInput.value);
  if (!base) {
    showError(tr('invalidBase'));
    appUrlInput.focus();
    return;
  }
  appBase = base;
  if (!(await ensurePermission(base))) {
    showError(tr('permission'));
    return;
  }
  const target = form.querySelector('input[name="target"]:checked')?.value === 'reading' ? 'reading' : 'bookmark';
  const tags = splitTags(tagsInput.value);
  const params = new URLSearchParams({
    url,
    title: titleInput.value.trim(),
    target,
  });
  if (tags.length) params.set('tags', tags.join(', '));
  if (hiddenInput.checked) params.set('hidden', '1');
  const expires = Number(expiresInput.value) || 0;
  if (expires > 0) params.set('expires', String(expires));

  submitButton.disabled = true;
  showStatus(tr('saving'));
  try {
    await api.storage.local.set({ appUrl: base });
    const result = await withHiddenTab(`save?${params.toString()}`, 'saveResult');
    if (result !== 'ok') throw new Error('save failed');
    showStatus(tr('saved'));
    setTimeout(() => window.close(), 700);
  } catch {
    submitButton.disabled = false;
    showStatus('');
    showError(tr('saveFailed'));
  }
});

languageSelect.addEventListener('change', async () => {
  applyLanguage(languageSelect.value);
  await api.storage.local.set({ language });
});

void init();
