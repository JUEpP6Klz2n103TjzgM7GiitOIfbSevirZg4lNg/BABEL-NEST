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

let knownTags = [];
let appBase = DEFAULT_APP_URL;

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
  tagsStatus.textContent = '（読み込み中）';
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
  const saved = await api.storage.local.get({ appUrl: DEFAULT_APP_URL });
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
    showError('接続先URLが正しくありません。');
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
    showError('http(s) URLを入力してください。');
    urlInput.focus();
    return;
  }
  const base = normalizeBase(appUrlInput.value);
  if (!base) {
    showError('接続先URLが正しくありません。');
    appUrlInput.focus();
    return;
  }
  appBase = base;
  if (!(await ensurePermission(base))) {
    showError('接続先へのアクセス権限が必要です。');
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
  showStatus('保存しています...');
  try {
    await api.storage.local.set({ appUrl: base });
    const result = await withHiddenTab(`save?${params.toString()}`, 'saveResult');
    if (result !== 'ok') throw new Error('save failed');
    showStatus('保存しました');
    setTimeout(() => window.close(), 700);
  } catch {
    submitButton.disabled = false;
    showStatus('');
    showError('保存できませんでした。BABEL NESTを開いて接続状態を確認してください。');
  }
});

void init();
