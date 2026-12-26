<script lang="ts">
  import { onDestroy } from 'svelte';
  import { app } from '../lib/store.svelte';
  import { t } from '../lib/i18n.svelte';
  import { displayUrl, formatDate, parseTagInput, safeHref } from '../lib/format';
  import { formatExpiresAt } from '../lib/expiry';
  import { tap } from '../lib/tap';
  import type { ReadingItem } from '../lib/types';
  import AddReadingForm from './AddReadingForm.svelte';
  import PrivateAccessBar from './PrivateAccessBar.svelte';
  import TagSuggest from './TagSuggest.svelte';
  import ViewToggle from './ViewToggle.svelte';

  type ReadingFilter = 'all' | 'unread' | 'done';
  type SortMode = 'newest' | 'oldest' | 'title';
  type ViewMode = 'list' | 'grid';
  const VIEW_KEY = 'neonmark.view.reading.v1';

  let filter = $state<ReadingFilter>('all');
  let tagFilter = $state('');
  let search = $state('');
  let sort = $state<SortMode>('newest');
  let viewMode = $state<ViewMode>(loadViewMode());

  function loadViewMode(): ViewMode {
    try {
      return localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list';
    } catch {
      return 'list';
    }
  }

  function setViewMode(mode: ViewMode): void {
    tap();
    viewMode = mode;
    try {
      localStorage.setItem(VIEW_KEY, mode);
    } catch {
      // ignore storage failures
    }
  }
  let confirmId = $state<string | null>(null);
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
  let editingTagsId = $state<string | null>(null);
  let editTags = $state('');
  let editTagsError = $state<string | null>(null);

  const visibleReading = $derived.by(() => {
    const now = Date.now();
    return app.snapshot.reading.filter((item) => {
      const meta = app.meta[item.id];
      if (typeof meta?.expiresAt === 'number' && meta.expiresAt <= now) return false;
      return app.privateView ? meta?.hidden === true : meta?.hidden !== true;
    });
  });

  const tagCounts = $derived(app.tagUsage(app.privateView));

  const visibleTags = (item: ReadingItem): string[] =>
    (app.meta[item.id]?.tags ?? []).filter((tag) => app.privateView || !app.isTagHidden(tag));
  const untaggedCount = $derived(visibleReading.filter((item) => visibleTags(item).length === 0).length);
  const activeTag = $derived(
    tagFilter === '__untagged__'
      ? tagFilter
      : tagFilter && tagCounts.some(([tag]) => tag === tagFilter)
        ? tagFilter
        : '',
  );

  const reading = $derived.by(() => {
    const query = search.trim().toLowerCase();
    let list = visibleReading.filter((item) => {
      const tags = app.meta[item.id]?.tags ?? [];
      if (activeTag === '__untagged__') {
        if (visibleTags(item).length > 0) return false;
      } else if (activeTag && !tags.includes(activeTag)) return false;
      if (!query) return true;
      if (item.title.toLowerCase().includes(query) || item.url.toLowerCase().includes(query)) return true;
      return tags.some((tag) => (app.privateView || !app.isTagHidden(tag)) && tag.includes(query));
    });
    if (sort === 'oldest') list = [...list].sort((a, b) => a.addedAt - b.addedAt || a.id.localeCompare(b.id));
    else if (sort === 'title') list = [...list].sort((a, b) => a.title.localeCompare(b.title, 'ja') || b.addedAt - a.addedAt);
    else list = [...list].sort((a, b) => b.addedAt - a.addedAt || b.id.localeCompare(a.id));
    return list;
  });
  const unread = $derived(reading.filter((item) => item.completedAt === null));
  const done = $derived(reading.filter((item) => item.completedAt !== null));
  const displayed = $derived(filter === 'done' ? done : filter === 'unread' ? unread : reading);
  const selectedEditTags = $derived(parseTagInput(editTags));
  const hasReadingFilters = $derived(search.trim().length > 0 || activeTag.length > 0);

  function resetReadingFilters(): void {
    tap();
    search = '';
    tagFilter = '';
  }

  function pad(value: number): string {
    return String(value).padStart(2, '0');
  }

  function cancelConfirm(): void {
    if (confirmTimer) clearTimeout(confirmTimer);
    confirmTimer = undefined;
    confirmId = null;
  }

  function toggleComplete(item: ReadingItem): void {
    tap();
    cancelConfirm();
    const result = item.completedAt === null ? app.completeReading(item.id) : app.reopenReading(item.id);
    if (result.ok) {
      app.notify(
        t(item.completedAt === null ? 'k334' : 'k335'),
        'ok',
      );
    } else {
      app.notify(result.error ?? t('k251'), 'error');
    }
  }

  function requestDelete(item: ReadingItem): void {
    tap();
    if (confirmId === item.id) {
      cancelConfirm();
      const result = app.deleteReading(item.id);
      if (result.ok) app.notify(t('k202'), 'ok');
      else app.notify(result.error ?? t('k203'), 'error');
      return;
    }
    if (confirmTimer) clearTimeout(confirmTimer);
    confirmId = item.id;
    confirmTimer = setTimeout(() => {
      confirmId = null;
      confirmTimer = undefined;
    }, 3000);
  }

  function toggleHidden(item: ReadingItem): void {
    tap();
    const next = !app.isHidden(item.id);
    app.setHidden(item.id, next);
    app.notify(t(next ? 'k327' : 'k328'), 'info');
  }

  function startEditTags(item: ReadingItem): void {
    tap();
    editingTagsId = item.id;
    editTags = (app.meta[item.id]?.tags ?? []).join(', ');
    editTagsError = null;
  }

  function cancelEditTags(): void {
    tap();
    editingTagsId = null;
    editTagsError = null;
  }

  function toggleEditTag(tag: string): void {
    tap();
    const current = parseTagInput(editTags);
    const next = current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag].slice(0, 8);
    editTags = next.join(', ');
    editTagsError = null;
  }

  function saveEditTags(event: SubmitEvent, item: ReadingItem): void {
    event.preventDefault();
    const tags = parseTagInput(editTags);
    if (tags.some((tag) => tag.length > 24)) {
      editTagsError = t('k119');
      return;
    }
    app.setReadingTags(item.id, tags);
    editingTagsId = null;
    editTagsError = null;
    app.notify(t('k250'), 'ok');
  }

  onDestroy(() => {
    if (confirmTimer) clearTimeout(confirmTimer);
  });
</script>

<div class="reading-panel">
  <AddReadingForm />

  <div class="reading-toolbar list-toolbar">
    <label class="field search-field">
      <span class="field-label">{t('k260')}</span>
      <span class="search-box">
        <svg class="search-glyph" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
          <circle cx="8.5" cy="8.5" r="4.5"></circle>
          <path d="M12 12l4 4"></path>
        </svg>
        <input
          class="input search-input"
          type="search"
          placeholder={t('k173')}
          autocomplete="off"
          spellcheck="false"
          bind:value={search}
          data-testid="reading-search"
        />
      </span>
    </label>
    <label class="field sort-field">
      <span class="field-label">{t('k184')}</span>
      <select class="input" bind:value={sort} data-testid="reading-sort">
        <option value="newest">{t('k240')}</option>
        <option value="oldest">{t('k204')}</option>
        <option value="title">{t('k110')}</option>
      </select>
    </label>
    <PrivateAccessBar />
    <ViewToggle mode={viewMode} onchange={setViewMode} prefix="reading" />
  </div>

  <div class="tag-filter reading-filters" role="group" aria-label={t('k300')}>
    <span class="filter-label" aria-hidden="true">{t('k266')}</span>
    <button
      class={{ chip: true, 'is-active': filter === 'all' }}
      type="button"
      onclick={() => {
        tap();
        filter = 'all';
      }}
      aria-pressed={filter === 'all'}
      data-testid="reading-filter-all"
    >
      {t('k76')} <span class="count">{pad(reading.length)}</span>
    </button>
    <button
      class={{ chip: true, 'is-active': filter === 'unread' }}
      type="button"
      onclick={() => {
        tap();
        filter = 'unread';
      }}
      aria-pressed={filter === 'unread'}
      data-testid="reading-filter-unread"
    >
      {t('k256')} <span class="count">{pad(unread.length)}</span>
    </button>
    <button
      class={{ chip: true, 'is-active': filter === 'done' }}
      type="button"
      onclick={() => {
        tap();
        filter = 'done';
      }}
      aria-pressed={filter === 'done'}
      data-testid="reading-filter-done"
    >
      {t('k297')} <span class="count">{pad(done.length)}</span>
    </button>
  </div>

  <div class="tag-filter" role="group" aria-label={t('k175')}>
    <span class="filter-label" aria-hidden="true">{t('k111')}</span>
    <button
      class={{ chip: true, 'is-active': !activeTag }}
      type="button"
      onclick={() => {
        tap();
        tagFilter = '';
      }}
    >
      {t('k76')} <span class="count">{pad(reading.length)}</span>
    </button>
    <button
      class={{ chip: true, 'is-active': activeTag === '__untagged__' }}
      type="button"
      onclick={() => {
        tap();
        tagFilter = activeTag === '__untagged__' ? '' : '__untagged__';
      }}
      aria-pressed={activeTag === '__untagged__'}
      data-testid="reading-tag-chip-untagged"
    >
      {t('k115')} <span class="count">{pad(untaggedCount)}</span>
    </button>
    {#each tagCounts as [tag, count] (tag)}
      <button
        class={{ chip: true, 'is-active': activeTag === tag }}
        type="button"
        onclick={() => {
          tap();
          tagFilter = activeTag === tag ? '' : tag;
        }}
        aria-pressed={activeTag === tag}
        data-testid="reading-tag-chip"
      >
        #{tag} <span class="count">{pad(count)}</span>
      </button>
    {/each}
  </div>

  <div class="list-meta">
    <span>
      <strong>{pad(displayed.length)}</strong> / {pad(reading.length)} {t('k185')}
      {#if activeTag}<span class="meta-tag">/ {activeTag === '__untagged__' ? t('k115') : `#${activeTag}`}</span>{/if}
    </span>
    {#if hasReadingFilters}
      <button class="reset-link" type="button" onclick={resetReadingFilters}>{t('k170')}</button>
    {/if}
  </div>

  {#if displayed.length === 0}
    <div class="empty-state" data-testid="reading-empty">
      {#if visibleReading.length === 0 && !activeTag && !search.trim()}
        {#if app.privateView}
          <span class="empty-title">{t('k318')}</span>
          <span class="empty-hint">{t('k305')}</span>
        {:else}
          <span class="empty-title">{t('k176')}</span>
          <span class="empty-hint">{t('k42')}</span>
        {/if}
      {:else if activeTag}
        <span class="empty-title">
          {activeTag === '__untagged__' ? t('k116') : t('k112', { tag: activeTag })}
        </span>
        <span class="empty-hint">{t('k121')}</span>
      {:else if filter === 'unread'}
        <span class="empty-title">{t('k257')}</span>
        <span class="empty-hint">{t('k77')}</span>
      {:else if filter === 'done'}
        <span class="empty-title">{t('k298')}</span>
        <span class="empty-hint">{t('k299')}</span>
      {:else}
        <span class="empty-title">{t('k181')}</span>
        <span class="empty-hint">{t('k262')}</span>
      {/if}
    </div>
  {:else}
    <ul class={{ 'reading-list': true, 'is-grid': viewMode === 'grid' }} data-testid="reading-list" data-view={viewMode}>
      {#each displayed as item, index (item.id)}
        <li
          class={{ 'reading-row': true, 'is-done': item.completedAt !== null, 'is-editing-tags': editingTagsId === item.id }}
          data-testid="reading-item"
        >
          <span class="row-index" aria-hidden="true">{pad(index + 1)}</span>
          <div class="row-main">
            <div class="reading-title-line">
              <a
                class="reading-title tappable"
                href={app.externalBrowserIntent(item.url) ?? safeHref(item.url)}
                target={app.externalBrowserIntent(item.url) ? '_self' : app.linkTarget}
                rel="noopener noreferrer"
                onclick={() => tap()}
                title={item.title}
                data-testid="reading-item-title"
              >
                {item.title}
              </a>
              <button
                class="share-btn"
                type="button"
                onclick={() => {
                  tap();
                  app.openShare(item.url, item.title);
                }}
                aria-label={t('k65', { title: item.title })}
                title={t('k193')}
                data-testid="reading-share"
              >
                <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                  <circle cx="15" cy="4.5" r="2"></circle>
                  <circle cx="5" cy="10" r="2"></circle>
                  <circle cx="15" cy="15.5" r="2"></circle>
                  <path d="M6.8 9l6.4-3.5M6.8 11l6.4 3.5"></path>
                </svg>
              </button>
            </div>
            <div class="row-flags">
              {#if app.meta[item.id]?.hidden}<span class="row-flag private">{t('k316')}</span>{/if}
              {#if item.completedAt !== null}<span class="row-flag done">{t('k297')}</span>{/if}
              {#if app.meta[item.id]?.expiresAt}
                <span class="row-flag expiry">{t('k286', { date: formatExpiresAt(app.meta[item.id]!.expiresAt!) })}</span>
              {/if}
            </div>
            {#if (app.meta[item.id]?.tags ?? []).some((tag) => app.privateView || !app.isTagHidden(tag))}
              <div class="row-tags">
                {#each (app.meta[item.id]?.tags ?? []).filter((tag) => app.privateView || !app.isTagHidden(tag)) as tag (tag)}
                  <button
                    type="button"
                    class={{ tag: true, 'is-active': activeTag === tag }}
                    onclick={() => {
                      tap();
                      tagFilter = activeTag === tag ? '' : tag;
                    }}
                    aria-label={t('k113', { tag })}
                    aria-pressed={activeTag === tag}
                  >
                    {tag}
                  </button>
                {/each}
              </div>
            {/if}
            {#if editingTagsId === item.id}
              <form class="tag-edit-form" onsubmit={(event) => saveEditTags(event, item)}>
                <div class="row-url" title={item.url}>{displayUrl(item.url)}</div>
                <label class="field">
                  <span class="field-label">{t('k123')}</span>
                  <input
                    class="input"
                    type="text"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    placeholder="later, design"
                    bind:value={editTags}
                    oninput={() => (editTagsError = null)}
                    data-testid="reading-edit-tags"
                  />
                </label>
                <TagSuggest selected={selectedEditTags} onpick={toggleEditTag} />
                {#if editTagsError}
                  <p class="form-error" role="alert">{editTagsError}</p>
                {/if}
                <div class="row-actions">
                  <button class="btn btn-sm btn-primary" type="submit" data-testid="reading-edit-tags-save">
                    {t('k189')}
                  </button>
                  <button class="btn btn-sm" type="button" onclick={cancelEditTags}>{t('k98')}</button>
                </div>
              </form>
            {/if}
          </div>
          <div class="row-foot">
            <span class="row-dates">
                <span>ADDED {formatDate(item.addedAt)}</span>
                {#if item.completedAt !== null}
                  <span class="done-date">// DONE {formatDate(item.completedAt)}</span>
                {/if}
              </span>
              <div class="row-actions">
                <button
                  class={{ btn: true, 'btn-sm': true, 'btn-primary': item.completedAt === null }}
                  type="button"
                  onclick={() => toggleComplete(item)}
                  data-testid="reading-action-toggle"
                >
                  {t(item.completedAt === null ? 'k336' : 'k337')}
                </button>
                <button
                  class="btn btn-sm"
                  type="button"
                  onclick={() => startEditTags(item)}
                  data-testid="reading-edit-tags-open"
                >
                  {t('k111')}
                </button>
                <button
                  class="btn btn-sm"
                  type="button"
                  onclick={() => toggleHidden(item)}
                  aria-label={t(app.isHidden(item.id) ? 'k329' : 'k330', { title: item.title })}
                  data-testid="reading-hide"
                >
                  {t(app.isHidden(item.id) ? 'k331' : 'k316')}
                </button>
                <button
                  class={{ btn: true, 'btn-sm': true, 'btn-danger': confirmId === item.id }}
                  type="button"
                  onclick={() => requestDelete(item)}
                  aria-label={
                    confirmId === item.id
                      ? t('k64', { title: item.title })
                      : t('k66', { title: item.title })
                  }
                  data-testid="reading-delete"
                >
                  {t(confirmId === item.id ? 'k332' : 'k333')}
                </button>
              </div>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .reading-panel {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .reading-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px;
  }








  .reading-list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--line);
    background: var(--panel-alpha);
  }

  .reading-row {
    position: relative;
    display: grid;
    grid-template-columns: 32px minmax(0, 1fr);
    gap: 12px;
    padding: 16px;
    border-bottom: 1px solid var(--line);
  }

  .reading-row:last-child {
    border-bottom: 0;
  }

  .reading-row::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 2px;
    background: transparent;
    transition: background-color var(--dur) var(--ease);
  }

  .reading-row:hover::before,
  .reading-row:focus-within::before {
    background: var(--accent);
  }

  .reading-row:hover {
    background: color-mix(in srgb, var(--accent) 2.5%, transparent);
  }




  .row-main {
    min-width: 0;
  }

  .reading-title-line {
    display: flex;
    align-items: baseline;
    gap: 10px;
    min-width: 0;
  }

  .row-index {
    flex: none;
    color: var(--accent);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    font-variant-numeric: tabular-nums;
  }

  .reading-title {
    color: var(--text);
    font-size: 16px;
    font-weight: 700;
    line-height: 1.45;
    overflow-wrap: anywhere;
    text-decoration: underline;
    text-decoration-color: transparent;
    text-underline-offset: 4px;
    transition:
      color var(--dur) var(--ease),
      text-decoration-color var(--dur) var(--ease);
  }

  .reading-title:hover {
    color: var(--accent);
    text-decoration-color: var(--accent);
  }

  .is-done .reading-title {
    color: var(--muted);
    text-decoration-color: var(--line-strong);
  }

  .is-done .reading-title:hover {
    color: var(--accent);
    text-decoration-color: var(--accent);
  }

  .row-url {
    margin-top: 2px;
    overflow: hidden;
    color: var(--muted);
    font-size: 11px;
    line-height: 1.6;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-top: 12px;
  }

  .row-dates {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    color: var(--dim);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.1em;
    font-variant-numeric: tabular-nums;
  }

  .done-date {
    color: var(--accent);
  }

  .row-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  @media (max-width: 640px) {
    .reading-row {
      grid-template-columns: 28px minmax(0, 1fr);
      gap: 10px;
      padding: 14px 12px;
    }

    .reading-title {
      font-size: 15px;
    }

    .row-foot {
      align-items: flex-start;
      flex-direction: column;
    }
  }

  .reading-toolbar {
    flex-wrap: wrap;
  }

  .meta-tag {
    color: var(--muted);
  }

  .tag-filter {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .tag-filter .chip {
    min-height: 34px;
  }

  .row-flags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }

  .row-flag {
    padding: 2px 6px;
    border: 1px solid var(--line-strong);
    color: var(--muted);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.08em;
  }

  .row-flag.private {
    border-color: var(--accent-line);
    color: var(--accent);
  }

  .row-flag.expiry {
    border-color: var(--danger-line);
    color: var(--danger);
  }

  .row-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 8px;
  }

  .row-tags .tag {
    min-height: 28px;
    padding: 3px 8px;
    border: 1px solid var(--line);
    background: var(--bg-deep);
    color: var(--muted);
    font-family: inherit;
    font-size: 10px;
  }

  .row-tags .tag:hover,
  .row-tags .tag.is-active {
    border-color: var(--accent-line);
    color: var(--accent);
  }

  .tag-edit-form {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 10px;
    padding: 10px;
    border: 1px solid var(--line);
    background: var(--bg-deep);
  }

  /* Compact quick-access layout refresh */
  .reading-panel {
    gap: 8px;
  }

  .reading-toolbar {
    display: flex;
    align-items: center;
    gap: 6px 10px;
    flex-wrap: wrap;
  }


  .tag-filter .chip {
    min-height: 28px;
    padding: 3px 8px;
    font-size: 10px;
  }

  .tag-filter {
    gap: 5px;
  }




  .reading-list {
    border: 0;
    border-top: 1px solid var(--line);
    background: transparent;
  }

  .reading-row {
    grid-template-columns: 26px minmax(0, 1fr);
    gap: 6px;
    padding: 8px 4px;
  }


  .reading-title {
    font-size: 14px;
    line-height: 1.35;
  }

  .row-url {
    margin-top: 0;
    font-size: 10px;
    line-height: 1.45;
  }

  .row-tags {
    margin-top: 4px;
    gap: 4px;
  }

  .row-tags .tag {
    min-height: 24px;
    padding: 2px 6px;
    font-size: 9px;
  }

  .row-flags {
    margin-top: 3px;
  }

  .row-foot {
    margin-top: 4px;
    gap: 4px 10px;
    justify-content: flex-start;
  }

  .row-dates {
    display: none;
  }

  .row-actions {
    gap: 4px;
    flex-wrap: wrap;
  }

  .row-actions .btn {
    min-height: 30px;
    padding: 4px 7px;
    font-size: 9px;
    letter-spacing: 0.04em;
  }

  .reading-panel .empty-state {
    padding: 28px 12px;
  }

  @media (max-width: 640px) {
    .reading-row {
      grid-template-columns: 24px minmax(0, 1fr);
      gap: 6px;
      padding: 8px 2px;
    }

    .reading-title {
      font-size: 14px;
    }

    .row-foot {
      flex-direction: column;
      align-items: flex-start;
    }

    .tag-filter {
      flex-wrap: nowrap;
      overflow-x: auto;
      padding-bottom: 2px;
      scrollbar-width: none;
    }

    .tag-filter::-webkit-scrollbar {
      display: none;
    }

    .tag-filter .chip {
      flex: none;
    }
  }

  .reading-list.is-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 8px;
    border-top: 0;
    background: transparent;
  }

  .reading-list.is-grid .reading-row {
    padding: 10px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--panel-translucent);
  }

  .reading-list.is-grid .reading-row:last-child {
    border-bottom: 1px solid var(--line);
  }

  .reading-list.is-grid .reading-row::before {
    display: none;
  }

  .reading-list.is-grid .reading-title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .reading-list.is-grid .row-actions .btn {
    min-height: 26px;
    padding: 3px 6px;
  }

  @media (max-width: 520px) {
    .reading-list.is-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }

    .reading-list.is-grid .reading-row {
      padding: 8px;
    }

    .reading-list.is-grid .reading-title {
      font-size: 12px;
    }

    .reading-list.is-grid .row-actions .btn {
      min-height: 26px;
      padding: 3px 5px;
      font-size: 9px;
    }
  }

  .search-box {
    position: relative;
    display: block;
  }

  .search-glyph {
    position: absolute;
    top: 50%;
    left: 10px;
    transform: translateY(-50%);
    width: 15px;
    height: 15px;
    color: var(--accent);
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    pointer-events: none;
  }

  .search-input {
    padding-left: 32px;
  }

  .search-input::-webkit-search-cancel-button {
    -webkit-appearance: none;
  }

  .reading-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 140px auto auto;
    gap: 8px;
    align-items: end;
  }

  .reading-toolbar .input {
    min-height: 38px;
    padding: 6px 10px;
    font-size: 12px;
  }

  .reading-toolbar .search-input {
    padding-left: 32px;
  }

  .reading-toolbar .sort-field select.input {
    padding-right: 32px;
  }

  .reading-filters {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
  }

  .filter-label {
    flex: none;
    color: var(--dim);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.04em;
    line-height: 1;
  }


  .reset-link {
    color: var(--muted);
    font-size: 10px;
    font-weight: 600;
    padding: 4px 0;
  }

  .reset-link:hover {
    color: var(--accent);
  }

  .reading-list.is-grid .reading-row.is-editing-tags {
    grid-column: 1 / -1;
    display: block;
    border-color: var(--accent-line);
    background: var(--panel);
  }

  .reading-list.is-grid .reading-row.is-editing-tags .tag-edit-form {
    width: 100%;
    margin-top: 0;
    padding: 0;
    border: 0;
    background: transparent;
  }

  @media (max-width: 820px) {
    .reading-toolbar {
      grid-template-columns: minmax(0, 1fr) auto auto;
    }

    .reading-toolbar .search-field {
      grid-column: 1 / -1;
    }

    .reading-toolbar .sort-field {
      grid-column: 1;
      grid-row: 2;
    }

    .reading-toolbar :global(.private-bar) {
      grid-column: 2;
      grid-row: 2;
      justify-self: end;
      align-self: end;
    }

    .reading-toolbar :global(.view-switch) {
      grid-column: 3;
      grid-row: 2;
      align-self: end;
    }
  }

  .row-flags:empty {
    display: none;
  }

  .reading-list.is-grid .row-flags {
    display: flex;
    min-height: 18px;
  }

  .reading-title {
    font-size: 17px;
  }

  .reading-list.is-grid .row-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
    width: 100%;
  }

  .reading-list.is-grid .row-actions .btn {
    width: 100%;
  }

  .reading-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 140px auto auto;
    gap: 8px;
    align-items: end;
  }

  .reading-toolbar .input {
    min-height: 38px;
    padding: 6px 10px;
    font-size: 12px;
  }

  .reading-toolbar .search-input {
    padding-left: 32px;
  }

  .reading-toolbar .sort-field select.input {
    padding-right: 32px;
  }

  @media (max-width: 640px) {
    .reading-title {
      font-size: 16px;
    }

    .reading-toolbar {
      grid-template-columns: minmax(0, 1fr) 136px;
      gap: 8px;
    }

    .reading-toolbar .search-field,
    .reading-toolbar .sort-field,
    .reading-toolbar :global(.private-bar),
    .reading-toolbar :global(.view-switch) {
      grid-column: auto;
      grid-row: auto;
      justify-self: stretch;
      align-self: end;
    }

    .reading-toolbar .sort-field .field-label {
      font-size: 0;
      gap: 0;
    }

    .row-actions {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 5px;
      width: 100%;
    }

    .row-actions .btn {
      width: 100%;
      padding-left: 4px;
      padding-right: 4px;
    }
  }

  @media (max-width: 520px) {
    .reading-list.is-grid .reading-title {
      font-size: 14px;
    }
  }

  .reading-panel {
    gap: 8px;
  }

  .reading-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 140px auto auto;
    gap: 8px;
    align-items: end;
  }

  .reading-toolbar .input {
    min-height: 38px;
    padding: 6px 10px;
    font-size: 12px;
  }

  .reading-toolbar .search-input {
    padding-left: 32px;
  }

  .reading-toolbar .sort-field select.input {
    padding-right: 32px;
  }

  .reading-filters {
    margin-top: 0;
  }

  .reading-list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
    border: 0;
    border-top: 1px solid var(--line);
    background: transparent;
  }

  .reading-row {
    position: relative;
    display: grid;
    grid-template-columns: 24px minmax(0, 1fr) auto;
    column-gap: 6px;
    row-gap: 4px;
    align-items: start;
    padding: 8px 6px;
    border-bottom: 1px solid var(--line);
  }

  .reading-row:last-child {
    border-bottom: 0;
  }

  .reading-row::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 2px;
    background: transparent;
    transition: background-color var(--dur) var(--ease);
  }

  .reading-row:hover::before,
  .reading-row:focus-within::before,
  .reading-row.is-editing-tags::before {
    background: var(--accent);
  }

  .reading-row:hover {
    background: color-mix(in srgb, var(--accent) 2.5%, transparent);
  }

  .reading-row .row-index {
    grid-column: 1;
    font-size: 10px;
    line-height: 1.5;
    padding-top: 3px;
  }

  .reading-row .row-main {
    grid-column: 2;
    min-width: 0;
  }

  .reading-title-line {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    min-width: 0;
  }

  .reading-title {
    display: inline;
    flex: 1;
    min-width: 0;
    font-size: 17px;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }

  .reading-row .row-flags {
    margin-top: 3px;
  }

  .row-flag.done {
    border-color: var(--accent-line);
    color: var(--accent);
  }

  .row-flags:empty {
    display: none;
  }

  .reading-row .row-tags {
    margin-top: 4px;
    gap: 4px;
  }

  .reading-row .row-tags .tag {
    min-height: 24px;
    padding: 2px 6px;
    font-size: 9px;
  }

  .reading-row .row-foot {
    grid-column: 3;
    align-self: center;
    justify-content: flex-end;
    gap: 4px;
    margin-top: 0;
  }

  .reading-row .row-dates {
    display: none;
  }

  .reading-row .row-actions {
    display: flex;
    flex-wrap: nowrap;
    gap: 4px;
  }

  .reading-row .row-actions .btn {
    min-height: 30px;
    padding: 4px 7px;
    font-size: 9px;
    letter-spacing: 0.04em;
  }

  .reading-row .tag-edit-form {
    margin-top: 8px;
    padding: 10px;
    border-radius: 10px;
  }

  .reading-list:not(.is-grid) .reading-row.is-editing-tags {
    grid-template-columns: 24px minmax(0, 1fr);
  }

  .reading-list:not(.is-grid) .reading-row.is-editing-tags .row-foot {
    grid-column: 2;
    justify-content: flex-start;
    margin-top: 4px;
  }

  .reading-list.is-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 8px;
    border-top: 0;
    background: transparent;
  }

  .reading-list.is-grid .reading-row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 116px;
    padding: 10px 11px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--panel-translucent);
  }

  .reading-list.is-grid .reading-row:last-child {
    border-bottom: 1px solid var(--line);
  }

  .reading-list.is-grid .reading-row::before {
    display: none;
  }

  .reading-list.is-grid .row-index {
    display: none;
  }

  .reading-list.is-grid .row-main {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    width: 100%;
    min-height: 0;
  }

  .reading-list.is-grid .reading-title-line {
    width: 100%;
  }

  .reading-list.is-grid .reading-title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: 13px;
  }

  .reading-list.is-grid .row-flags {
    display: flex;
    min-height: 18px;
  }

  .reading-list.is-grid .row-foot {
    display: flex;
    width: 100%;
    margin-top: auto;
    padding-top: 6px;
  }

  .reading-list.is-grid .row-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
    width: 100%;
  }

  .reading-list.is-grid .row-actions .btn {
    width: 100%;
    min-height: 26px;
    padding: 3px 6px;
  }

  .reading-list.is-grid .reading-row.is-editing-tags {
    grid-column: 1 / -1;
    display: block;
    min-height: 0;
    padding: 12px;
    border-color: var(--accent-line);
    background: var(--panel);
  }

  @media (max-width: 820px) {
    .reading-toolbar {
      grid-template-columns: minmax(0, 1fr) auto auto;
    }

    .reading-toolbar .search-field {
      grid-column: 1 / -1;
    }

    .reading-toolbar .sort-field {
      grid-column: 1;
      grid-row: 2;
    }

    .reading-toolbar :global(.private-bar) {
      grid-column: 2;
      grid-row: 2;
      justify-self: end;
      align-self: end;
    }

    .reading-toolbar :global(.view-switch) {
      grid-column: 3;
      grid-row: 2;
      align-self: end;
    }
  }

  @media (max-width: 640px) {
    .reading-row {
      grid-template-columns: 20px minmax(0, 1fr);
      padding: 8px 4px;
    }

    .reading-title {
      font-size: 16px;
    }

    .reading-row .row-foot {
      grid-column: 2;
      align-items: center;
      flex-direction: row;
      justify-content: flex-start;
      width: 100%;
      margin-top: 2px;
    }

    .reading-row .row-actions {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 5px;
      width: 100%;
    }

    .reading-row .row-actions .btn {
      width: 100%;
      padding-left: 4px;
      padding-right: 4px;
    }
  }

  @media (max-width: 520px) {
    .reading-list.is-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }

    .reading-list.is-grid .reading-row {
      min-height: 0;
      padding: 8px;
    }

    .reading-list.is-grid .reading-title {
      font-size: 14px;
    }

    .reading-list.is-grid .row-actions .btn {
      min-height: 26px;
      padding: 3px 5px;
      font-size: 9px;
    }
  }

  @media (min-width: 641px) {
    .reading-list:not(.is-grid) .row-actions {
      display: grid;
      grid-template-columns: 64px 44px 46px 54px;
      gap: 4px;
    }

    .reading-list:not(.is-grid) .row-actions .btn {
      width: 100%;
      padding-left: 4px;
      padding-right: 4px;
    }
  }
</style>
