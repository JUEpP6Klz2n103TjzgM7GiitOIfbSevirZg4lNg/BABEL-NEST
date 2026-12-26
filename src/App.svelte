<script lang="ts">
  import { t } from './lib/i18n.svelte';
  import { onMount, tick } from 'svelte';
  import { app } from './lib/store.svelte';
  import { parseInvite } from './lib/invite';
  import { parseTagInput } from './lib/format';
  import { expiresAtFromMinutes } from './lib/expiry';
  import { tap } from './lib/tap';
  import Header from './components/Header.svelte';
  import StatsBar from './components/StatsBar.svelte';
  import BookmarkPanel from './components/BookmarkPanel.svelte';
  import ReadingPanel from './components/ReadingPanel.svelte';
  import SyncOverlay from './components/SyncOverlay.svelte';
  import SettingsOverlay from './components/SettingsOverlay.svelte';
  import ShareOverlay from './components/ShareOverlay.svelte';
  import Toast from './components/Toast.svelte';

  type TabId = 'bookmarks' | 'reading';

  let tab = $state<TabId>('bookmarks');
  let syncOpen = $state(false);
  let settingsOpen = $state(false);
  let pendingInviteInput = $state<string | null>(null);
  let pendingInviteKey = $state(0);

  let saveDraft = $state<ReturnType<typeof draftFromHash>>(null);

  const bookmarkCount = $derived(app.snapshot.stats.bookmarks);
  const readingCount = $derived(app.snapshot.stats.readingUnread + app.snapshot.stats.readingDone);

  function draftFromHash(hash: string) {
    const params = new URLSearchParams(hash.slice(5));
    const text = (params.get('text') ?? '').trim();
    let url = (params.get('url') ?? '').trim();
    let title = (params.get('title') ?? '').trim();
    if (!url) {
      const match = text.match(/https?:\/\/\S+/i);
      if (match) {
        url = match[0];
        if (!title) title = text.replace(match[0], '').trim();
      }
    }
    if (!url) return null;
    return {
      url: url.slice(0, 4096),
      title: title.slice(0, 512),
      tags: (params.get('tags') ?? '').slice(0, 512),
      hidden: params.get('hidden') === '1',
      expires: Number(params.get('expires')) || 0,
      target: params.get('target') === 'reading' ? ('reading' as const) : ('bookmark' as const),
    };
  }

  $effect(() => {
    if (!app.ready || !saveDraft) return;
    const draft = saveDraft;
    saveDraft = null;
    const options = { hidden: draft.hidden, expiresAt: expiresAtFromMinutes(draft.expires) };
    const tags = parseTagInput(draft.tags);
    const result =
      draft.target === 'reading'
        ? app.addReading(draft.url, draft.title, tags, options)
        : app.addBookmark(draft.url, draft.title, tags, options);
    document.documentElement.dataset.saveResult = result.ok ? 'ok' : 'error';
  });

  function pad(value: number): string {
    return String(value).padStart(2, '0');
  }

  function openSync(): void {
    app.clearToasts();
    pendingInviteInput = null;
    pendingInviteKey += 1;
    syncOpen = true;
  }

  function closeSync(): void {
    syncOpen = false;
    pendingInviteInput = null;
  }

  function openSettings(): void {
    app.clearToasts();
    settingsOpen = true;
  }

  function closeSettings(): void {
    settingsOpen = false;
  }

  function modalOpen(): boolean {
    return Boolean(document.querySelector('[data-testid="sync-overlay"], [data-testid="settings-overlay"], [data-testid="private-unlock"]'));
  }

  function onGlobalKeydown(event: KeyboardEvent): void {
    if (event.defaultPrevented || modalOpen()) return;
    const target = event.target;
    if (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const key = event.key.toLowerCase();
    if (key === '/' || ((event.ctrlKey || event.metaKey) && key === 'k')) {
      event.preventDefault();
      const selector = tab === 'bookmarks' ? '[data-testid="bookmark-search"]' : '[data-testid="reading-search"]';
      void tick().then(() => {
        const search = document.querySelector<HTMLInputElement>(selector);
        search?.focus();
        search?.select();
      });
      return;
    }
    if (key === 'n' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const selector = tab === 'bookmarks' ? '[data-testid="bookmark-url"]' : '[data-testid="reading-url"]';
      const input = document.querySelector<HTMLInputElement>(selector);
      input?.scrollIntoView({ block: 'nearest' });
      input?.focus();
    }
  }

  // Sync invite links (`/#invite=<groupId>.<inviteId>.<secret>`) can be
  // opened from the system camera or another app. Strip the fragment and show
  // the one-time-password confirmation step.
  onMount(() => {
    const clearHash = (): void => window.history.replaceState(null, '', window.location.pathname + window.location.search);
    const openFromHash = (): void => {
      const hash = window.location.hash;
      if (!hash) return;
      if (parseInvite(hash)) {
        clearHash();
        pendingInviteInput = hash;
        pendingInviteKey += 1;
        syncOpen = true;
        return;
      }
      if (hash.startsWith('#sync=')) {
        clearHash();
        pendingInviteInput = '__legacy_link__';
        pendingInviteKey += 1;
        syncOpen = true;
        app.notify(t('k244'), 'info', 5000);
        return;
      }
      if (hash.startsWith('#add?') || hash.startsWith('#save?')) {
        const draft = draftFromHash(hash);
        clearHash();
        if (!draft) {
          if (hash.startsWith('#save?')) document.documentElement.dataset.saveResult = 'error';
          else app.notify(t('k41'), 'error');
          return;
        }
        if (hash.startsWith('#save?')) {
          saveDraft = draft;
          return;
        }
        app.queueAdd(draft.url, draft.title, draft.tags, draft.target);
        tab = draft.target === 'reading' ? 'reading' : 'bookmarks';
      }
    };
    openFromHash();
    window.addEventListener('hashchange', openFromHash);
    window.addEventListener('keydown', onGlobalKeydown);
    return () => {
      window.removeEventListener('hashchange', openFromHash);
      window.removeEventListener('keydown', onGlobalKeydown);
    };
  });

  function selectTab(next: TabId): void {
    if (tab === next) return;
    tap();
    tab = next;
  }

  async function onTabKeydown(event: KeyboardEvent, current: TabId): Promise<void> {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const next: TabId = current === 'bookmarks' ? 'reading' : 'bookmarks';
    tap();
    tab = next;
    await tick();
    document.getElementById(`tab-${next}`)?.focus();
  }
</script>

<svelte:head>
  <title>BABEL NEST // Bookmark &amp; Reading Terminal</title>
</svelte:head>

<a class="skip-link" href="#main">{t('k259')}</a>

<div class="app-shell">
  <Header onopen={openSync} onset={openSettings} />

  <main class="shell" id="main">
    {#if app.fatalError}
      <section class="panel fatal-panel" role="alert">
        <div class="panel-head">
          <h2 class="panel-title">FATAL // BOOT ERROR</h2>
          <span class="fatal-code">E-INIT</span>
        </div>
        <div class="fatal-body">
          <p class="fatal-title">{t('k23')}</p>
          <p class="fatal-desc">{app.fatalError}</p>
          <button class="btn btn-primary" type="button" onclick={() => location.reload()}>
            {t('k198')}
          </button>
        </div>
      </section>
    {:else if !app.ready}
      <section class="boot-panel panel" aria-live="polite" aria-busy="true">
        <div class="panel-head">
          <h2 class="panel-title">BOOT // BABEL NEST</h2>
          <span class="boot-code">WASM + IDB</span>
        </div>
        <div class="boot-body">
          <div class="boot-glyph" aria-hidden="true">
            <span></span><span></span><span></span><span></span><span></span><span></span>
          </div>
          <p class="boot-title">{t('k38')}<span class="boot-cursor">_</span></p>
          <p class="boot-desc">
            {t('k229')}
          </p>
        </div>
      </section>
    {:else}
      <StatsBar />

      <div class="workspace">
        <div class="primary">
          <div class="tabs" role="tablist" aria-label={t('k167')}>
            <button
              class={{ tab: true, 'is-active': tab === 'bookmarks' }}
              id="tab-bookmarks"
              type="button"
              role="tab"
              aria-selected={tab === 'bookmarks'}
              aria-controls="panel-bookmarks"
              tabindex={tab === 'bookmarks' ? 0 : -1}
              onclick={() => selectTab('bookmarks')}
              onkeydown={(event) => onTabKeydown(event, 'bookmarks')}
              data-testid="tab-bookmarks"
            >
              <span class="tab-label">{t('k150')}</span>
              <span class="tab-count">{pad(bookmarkCount)}</span>
            </button>
            <button
              class={{ tab: true, 'is-active': tab === 'reading' }}
              id="tab-reading"
              type="button"
              role="tab"
              aria-selected={tab === 'reading'}
              aria-controls="panel-reading"
              tabindex={tab === 'reading' ? 0 : -1}
              onclick={() => selectTab('reading')}
              onkeydown={(event) => onTabKeydown(event, 'reading')}
              data-testid="tab-reading"
            >
              <span class="tab-label">{t('k172')}</span>
              <span class="tab-count">{pad(readingCount)}</span>
            </button>
          </div>

          <div
            class="tab-panel"
            id="panel-bookmarks"
            role="tabpanel"
            aria-labelledby="tab-bookmarks"
            hidden={tab !== 'bookmarks'}
          >
            <BookmarkPanel />
          </div>
          <div
            class="tab-panel"
            id="panel-reading"
            role="tabpanel"
            aria-labelledby="tab-reading"
            hidden={tab !== 'reading'}
          >
            <ReadingPanel />
          </div>
        </div>

      </div>
    {/if}
  </main>

  {#if syncOpen}
    {#key pendingInviteKey}
      <SyncOverlay initialInvite={pendingInviteInput} onclose={closeSync} />
    {/key}
  {/if}

  {#if settingsOpen}
    <SettingsOverlay onclose={closeSettings} />
  {/if}

  {#if app.shareTarget}
    <ShareOverlay />
  {/if}

  <Toast />
</div>

<style>
  .skip-link {
    position: fixed;
    top: 8px;
    left: 8px;
    z-index: 200;
    padding: 10px 14px;
    border: 1px solid var(--accent);
    background: var(--accent);
    color: var(--accent-ink);
    font-size: 12px;
    font-weight: 700;
    transform: translateY(-200%);
  }

  .skip-link:focus {
    transform: translateY(0);
  }

  .app-shell {
    display: flex;
    flex-direction: column;
    min-height: 100vh;
    min-height: 100dvh;
  }

  .shell {
    flex: 1;
    width: min(1120px, 100%);
    margin: 0 auto;
    padding: 10px 20px calc(28px + env(safe-area-inset-bottom, 0px));
  }

  .workspace {
    margin-top: 8px;
  }

  .primary {
    min-width: 0;
  }

  .tabs {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: var(--bg-deep);
    margin-bottom: 6px;
  }

  .tab {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 34px;
    margin: 0;
    padding: 6px 14px;
    border: 0;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0;
    line-height: 1.2;
    white-space: nowrap;
  }

  .tab:hover:not(.is-active) {
    color: var(--text);
  }

  .tab.is-active {
    color: var(--accent-ink);
    background: var(--accent);
    border-color: transparent;
    font-weight: 800;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  }

  .tab.is-active .tab-count {
    color: var(--accent-ink);
    opacity: 0.78;
  }

  .tab-count {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    padding: 0;
    border: 0;
    background: transparent;
    color: inherit;
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0;
    font-variant-numeric: tabular-nums;
    opacity: 0.72;
  }

  .tab-panel[hidden] {
    display: none;
  }

  .fatal-panel {
    max-width: 680px;
    margin: 48px auto;
    border-color: var(--danger-line);
  }

  .fatal-code {
    color: var(--danger);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.12em;
  }

  .fatal-body {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
    padding: 24px;
  }

  .fatal-title {
    color: var(--danger);
    font-size: 18px;
    font-weight: 800;
  }

  .fatal-desc {
    color: var(--muted);
    font-size: 12px;
    line-height: 1.7;
  }

  .boot-panel {
    max-width: 720px;
    margin: 48px auto;
  }

  .boot-code {
    color: var(--dim);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.12em;
  }

  .boot-body {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding: 48px 24px;
    text-align: center;
  }

  .boot-glyph {
    display: flex;
    gap: 4px;
    margin-bottom: 8px;
  }

  .boot-glyph span {
    width: 10px;
    height: 24px;
    background: var(--accent);
    opacity: 0.22;
  }

  .boot-glyph span:nth-child(1),
  .boot-glyph span:nth-child(2),
  .boot-glyph span:nth-child(3) {
    opacity: 1;
  }

  .boot-title {
    color: var(--text);
    font-size: 15px;
    font-weight: 700;
    line-height: 1.6;
  }

  .boot-cursor {
    color: var(--accent);
  }

  .boot-desc {
    max-width: 44ch;
    color: var(--muted);
    font-size: 12px;
    line-height: 1.7;
  }

  @media (max-width: 720px) {
    .shell {
      padding: 8px 12px calc(24px + env(safe-area-inset-bottom, 0px));
    }

    .workspace {
      margin-top: 6px;
    }

    .tabs {
      display: flex;
      width: 100%;
    }

    .tab {
      flex: 1;
      min-height: 36px;
      padding: 6px 10px;
      font-size: 13px;
    }
  }

  @media (max-width: 360px) {
    .tab-label {
      letter-spacing: 0.02em;
    }

    .tab-count {
      min-width: 24px;
      padding: 1px 3px;
    }
  }
</style>
