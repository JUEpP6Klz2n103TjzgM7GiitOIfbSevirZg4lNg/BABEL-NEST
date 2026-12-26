<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { app } from '../lib/store.svelte';
  import { t } from '../lib/i18n.svelte';
  import { formatDate, formatTime, parseTagInput, safeHref } from '../lib/format';
  import { EXPIRY_OPTIONS, expiresAtFromMinutes, formatExpiresAt } from '../lib/expiry';
  import { tap } from '../lib/tap';
  import type { Bookmark } from '../lib/types';
  import AddBookmarkForm from './AddBookmarkForm.svelte';
  import ViewToggle from './ViewToggle.svelte';
  import PrivateAccessBar from './PrivateAccessBar.svelte';
  import TagSuggest from './TagSuggest.svelte';

  type SortMode = 'newest' | 'oldest' | 'title';
  type ViewMode = 'list' | 'grid';
  const VIEW_KEY = 'neonmark.view.bookmarks.v1';

  let search = $state('');
  let sort = $state<SortMode>('newest');
  let tagFilter = $state('');
  let editingId = $state<string | null>(null);
  let editUrl = $state('');
  let editTitle = $state('');
  let editTags = $state('');
  let editHidden = $state(false);
  let editExpiryMinutes = $state(-1);
  let editError = $state<string | null>(null);
  let editUrlInput: HTMLInputElement | undefined = $state();
  let confirmId = $state<string | null>(null);
  let confirmTimer: ReturnType<typeof setTimeout> | undefined;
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

  const bookmarks = $derived.by(() => {
    const now = Date.now();
    return app.snapshot.bookmarks.filter((bookmark) => {
      const meta = app.meta[bookmark.id];
      if (typeof meta?.expiresAt === 'number' && meta.expiresAt <= now) return false;
      return app.privateView ? meta?.hidden === true : meta?.hidden !== true;
    });
  });
  const selectedEditTags = $derived(parseTagInput(editTags));

  const tagCounts = $derived(app.tagUsage(app.privateView));

  const untaggedCount = $derived(bookmarks.filter((bookmark) => bookmark.tags.length === 0).length);
  const activeTag = $derived(
    tagFilter === '__untagged__'
      ? tagFilter
      : tagFilter && tagCounts.some(([tag]) => tag === tagFilter)
        ? tagFilter
        : '',
  );

  const filtered = $derived.by(() => {
    const query = search.trim().toLowerCase();
    let list = bookmarks.filter((bookmark) => {
      if (activeTag === '__untagged__') {
        if (bookmark.tags.length > 0) return false;
      } else if (activeTag && !bookmark.tags.includes(activeTag)) return false;
      if (!query) return true;
      return (
        bookmark.title.toLowerCase().includes(query) ||
        bookmark.url.toLowerCase().includes(query) ||
        bookmark.tags.some((tag) => (app.privateView || !app.isTagHidden(tag)) && tag.includes(query))
      );
    });
    if (sort === 'oldest') {
      list = [...list].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    } else if (sort === 'title') {
      list = [...list].sort(
        (a, b) => a.title.localeCompare(b.title, 'ja') || b.createdAt - a.createdAt,
      );
    }
    return list;
  });

  const hasFilters = $derived(search.trim().length > 0 || activeTag.length > 0);

  function pad(value: number): string {
    return String(value).padStart(2, '0');
  }

  function resetFilters(): void {
    tap();
    search = '';
    tagFilter = '';
  }

  function toggleTag(tag: string): void {
    tap();
    tagFilter = activeTag === tag ? '' : tag;
  }

  async function startEdit(bookmark: Bookmark): Promise<void> {
    tap();
    cancelConfirm();
    editingId = bookmark.id;
    editUrl = bookmark.url;
    editTitle = bookmark.title;
    editTags = bookmark.tags.join(', ');
    editHidden = app.isHidden(bookmark.id);
    editExpiryMinutes = -1;
    editError = null;
    await tick();
    editUrlInput?.focus();
    editUrlInput?.select();
  }

  function cancelEdit(): void {
    tap();
    editingId = null;
    editError = null;
  }

  function saveEdit(event: SubmitEvent, bookmark: Bookmark): void {
    event.preventDefault();
    editError = null;
    const result = app.updateBookmark(bookmark.id, editUrl, editTitle, parseTagInput(editTags));
    if (!result.ok) {
      editError = result.error ?? t('k154');
      return;
    }
    app.setHidden(bookmark.id, editHidden);
    if (editExpiryMinutes >= 0) {
      app.setExpiresAt(bookmark.id, expiresAtFromMinutes(editExpiryMinutes));
    }
    editingId = null;
    app.notify(t('k250'), 'ok');
  }

  function toggleEditTag(tag: string): void {
    tap();
    const current = parseTagInput(editTags);
    const next = current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag].slice(0, 8);
    editTags = next.join(', ');
    editError = null;
  }

  function toggleHidden(bookmark: Bookmark): void {
    tap();
    const next = !app.isHidden(bookmark.id);
    app.setHidden(bookmark.id, next);
    app.notify(t(next ? 'k327' : 'k328'), 'info');
  }

  function cancelConfirm(): void {
    if (confirmTimer) clearTimeout(confirmTimer);
    confirmTimer = undefined;
    confirmId = null;
  }

  function requestDelete(bookmark: Bookmark): void {
    tap();
    if (editingId === bookmark.id) editingId = null;
    if (confirmId === bookmark.id) {
      cancelConfirm();
      const result = app.deleteBookmark(bookmark.id);
      if (result.ok) app.notify(t('k202'), 'ok');
      else app.notify(result.error ?? t('k203'), 'error');
      return;
    }
    if (confirmTimer) clearTimeout(confirmTimer);
    confirmId = bookmark.id;
    confirmTimer = setTimeout(() => {
      confirmId = null;
      confirmTimer = undefined;
    }, 3000);
  }

  function addToReading(bookmark: Bookmark): void {
    tap();
    const existing = app.snapshot.reading.find((item) => item.url === bookmark.url);
    if (existing) {
      app.notify(
        existing.completedAt !== null
          ? t('k71')
          : t('k70'),
        'info',
      );
      return;
    }
    const meta = app.meta[bookmark.id];
    const result = app.addReading(bookmark.url, bookmark.title, bookmark.tags, {
      hidden: meta?.hidden === true,
      expiresAt: meta?.expiresAt ?? null,
    });
    if (result.ok) app.notify(t('k302'), 'ok');
    else app.notify(result.error ?? t('k304'), 'error');
  }

  onDestroy(() => {
    if (confirmTimer) clearTimeout(confirmTimer);
  });
</script>

<div class="bookmark-panel">
  <AddBookmarkForm />

  <div class="list-toolbar">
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
          placeholder={t('k155')}
          autocomplete="off"
          spellcheck="false"
          bind:value={search}
          data-testid="bookmark-search"
        />
      </span>
    </label>
    <label class="field sort-field">
      <span class="field-label">{t('k184')}</span>
      <select class="input" bind:value={sort} data-testid="bookmark-sort">
        <option value="newest">{t('k240')}</option>
        <option value="oldest">{t('k204')}</option>
        <option value="title">{t('k110')}</option>
      </select>
    </label>
    <PrivateAccessBar />
    <ViewToggle mode={viewMode} onchange={setViewMode} prefix="bookmark" />
  </div>

  <div class="tag-filter" role="group" aria-label={t('k114')}>
    <button
      class={{ chip: true, 'is-active': !activeTag }}
      type="button"
      onclick={() => {
        tap();
        tagFilter = '';
      }}
    >
      {t('k76')} <span class="count">{pad(bookmarks.length)}</span>
    </button>
    <button
      class={{ chip: true, 'is-active': activeTag === '__untagged__' }}
      type="button"
      onclick={() => {
        tap();
        tagFilter = activeTag === '__untagged__' ? '' : '__untagged__';
      }}
      aria-pressed={activeTag === '__untagged__'}
      data-testid="tag-chip-untagged"
    >
      {t('k115')} <span class="count">{pad(untaggedCount)}</span>
    </button>
    {#each tagCounts as [tag, count] (tag)}
      <button
        class={{ chip: true, 'is-active': activeTag === tag }}
        type="button"
        onclick={() => toggleTag(tag)}
        aria-pressed={activeTag === tag}
        data-testid="tag-chip"
      >
        #{tag} <span class="count">{pad(count)}</span>
      </button>
    {/each}
  </div>

  <div class="list-meta">
    <span>
      <strong>{pad(filtered.length)}</strong> / {pad(bookmarks.length)} {t('k185')}
      {#if activeTag}<span class="meta-tag">/ {activeTag === '__untagged__' ? t('k115') : `#${activeTag}`}</span>{/if}
    </span>
    {#if hasFilters}
      <button class="reset-link" type="button" onclick={resetFilters}>{t('k170')}</button>
    {/if}
  </div>

  {#if filtered.length === 0}
    <div class="empty-state" data-testid="bookmark-empty">
      {#if bookmarks.length === 0}
        <span class="empty-title">{t('k153')}</span>
        <span class="empty-hint">{t('k43')}</span>
      {:else}
        <span class="empty-title">{t('k182')}</span>
        <span class="empty-hint">{t('k261')}</span>
      {/if}
    </div>
  {:else}
    <ul class={{ 'bookmark-list': true, 'is-grid': viewMode === 'grid' }} data-testid="bookmark-list" data-view={viewMode}>
      {#each filtered as bookmark, index (bookmark.id)}
        <li
          class={{ 'bookmark-row': true, 'is-editing': editingId === bookmark.id }}
          data-testid="bookmark-item"
          data-bookmark-id={bookmark.id}
        >
          {#if editingId === bookmark.id}
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape bubbles up from the edit inputs) -->
            <form
              class="edit-form"
              onsubmit={(event) => saveEdit(event, bookmark)}
              onkeydown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  cancelEdit();
                }
              }}
              novalidate
            >
              <div class="edit-head">
                <span class="row-index" aria-hidden="true">{pad(index + 1)}</span>
                <span class="edit-label">{t('k280')}</span>
              </div>
              <div class="edit-grid">
                <label class="field edit-url">
                  <span class="field-label">URL</span>
                  <input
                    bind:this={editUrlInput}
                    class="input"
                    type="text"
                    inputmode="url"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    bind:value={editUrl}
                    oninput={() => (editError = null)}
                    data-testid="bookmark-edit-url"
                  />
                </label>
                <label class="field edit-title">
                  <span class="field-label">{t('k109')}</span>
                  <input
                    class="input"
                    type="text"
                    autocomplete="off"
                    bind:value={editTitle}
                    oninput={() => (editError = null)}
                    data-testid="bookmark-edit-title"
                  />
                </label>
                <label class="field edit-tags">
                  <span class="field-label">{t('k111')}</span>
                  <input
                    class="input"
                    type="text"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    bind:value={editTags}
                    oninput={() => (editError = null)}
                    data-testid="bookmark-edit-tags"
                  />
                </label>
              </div>
              <TagSuggest selected={selectedEditTags} onpick={toggleEditTag} />
              <div class="edit-options">
                <label class="inline-check">
                  <input type="checkbox" bind:checked={editHidden} data-testid="bookmark-edit-hidden" />
                  <span>{t('k316')}</span>
                </label>
                <label class="inline-field">
                  <span>{t('k285')}</span>
                  <select class="input input-compact" bind:value={editExpiryMinutes} data-testid="bookmark-edit-expiry">
                    <option value={-1}>{t('k219')}</option>
                    {#each EXPIRY_OPTIONS as option (option.minutes)}
                      <option value={option.minutes}>{t(option.label)}</option>
                    {/each}
                  </select>
                </label>
              </div>
              {#if editError}
                <p class="form-error" role="alert" data-testid="bookmark-edit-error">{editError}</p>
              {/if}
              <div class="edit-actions">
                <span class="edit-hint">{t('k28')}</span>
                <div class="edit-buttons">
                  <button class="btn btn-sm btn-ghost" type="button" onclick={cancelEdit}>
                    {t('k98')}
                  </button>
                  <button class="btn btn-sm btn-primary" type="submit" data-testid="bookmark-edit-save">
                    {t('k189')}
                  </button>
                </div>
              </div>
            </form>
          {:else}
            <span class="row-index" aria-hidden="true">{pad(index + 1)}</span>
            <div class="row-main">
              <div class="row-title-line">
                <a
                  class="row-title tappable"
                  href={app.externalBrowserIntent(bookmark.url) ?? safeHref(bookmark.url)}
                  target={app.externalBrowserIntent(bookmark.url) ? '_self' : app.linkTarget}
                  rel="noopener noreferrer"
                  onclick={() => tap()}
                  title={bookmark.title}
                  data-testid="bookmark-item-title"
                >
                  {bookmark.title}
                </a>
                <button
                  class="share-btn"
                  type="button"
                  onclick={() => {
                    tap();
                    app.openShare(bookmark.url, bookmark.title);
                  }}
                  aria-label={t('k65', { title: bookmark.title })}
                  title={t('k193')}
                  data-testid="bookmark-share"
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
                {#if app.meta[bookmark.id]?.hidden}<span class="row-flag private">{t('k316')}</span>{/if}
                {#if app.meta[bookmark.id]?.expiresAt}
                  <span class="row-flag expiry">{t('k286', { date: formatExpiresAt(app.meta[bookmark.id]!.expiresAt!) })}</span>
                {/if}
              </div>
              {#if bookmark.tags.some((tag) => app.privateView || !app.isTagHidden(tag))}
                <div class="row-tags">
                  {#each bookmark.tags.filter((tag) => app.privateView || !app.isTagHidden(tag)) as tag (tag)}
                    <button
                      type="button"
                      class={{ tag: true, 'is-active': activeTag === tag }}
                      onclick={() => toggleTag(tag)}
                      aria-label={t('k113', { tag })}
                      aria-pressed={activeTag === tag}
                    >
                      {tag}
                    </button>
                  {/each}
                </div>
              {/if}
            </div>
            <div class="row-foot">
              <time
                class="row-date"
                datetime={new Date(bookmark.createdAt).toISOString()}
                title={t('k187', { date: formatDate(bookmark.createdAt), time: formatTime(bookmark.createdAt) })}
              >
                ADDED {formatDate(bookmark.createdAt)}
              </time>
              <div class="row-actions">
                <button
                  class="btn btn-sm"
                  type="button"
                  onclick={() => addToReading(bookmark)}
                  title={t('k174')}
                  data-testid="bookmark-add-reading"
                >
                  {t('k1')}
                </button>
                <button
                  class="btn btn-sm"
                  type="button"
                  onclick={() => toggleHidden(bookmark)}
                  aria-label={t(app.isHidden(bookmark.id) ? 'k329' : 'k330', { title: bookmark.title })}
                  data-testid="bookmark-hide"
                >
                  {t(app.isHidden(bookmark.id) ? 'k331' : 'k316')}
                </button>
                <button
                  class="btn btn-sm"
                  type="button"
                  onclick={() => startEdit(bookmark)}
                  aria-label={t('k67', { title: bookmark.title })}
                  data-testid="bookmark-edit"
                >
                  {t('k280')}
                </button>
                <button
                  class={{ btn: true, 'btn-sm': true, 'btn-danger': confirmId === bookmark.id }}
                  type="button"
                  onclick={() => requestDelete(bookmark)}
                  aria-label={
                    confirmId === bookmark.id
                      ? t('k64', { title: bookmark.title })
                      : t('k66', { title: bookmark.title })
                  }
                  data-testid="bookmark-delete"
                >
                  {t(confirmId === bookmark.id ? 'k332' : 'k333')}
                </button>
              </div>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .bookmark-panel {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .list-toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 200px;
    gap: 12px;
    align-items: end;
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

  .tag-filter {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .list-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 20px;
    color: var(--dim);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  .list-meta strong {
    color: var(--accent);
    font-weight: 700;
  }

  .meta-tag {
    color: var(--muted);
  }

  .reset-link {
    flex: none;
    color: var(--muted);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.1em;
    padding: 4px 0;
  }

  .reset-link:hover {
    color: var(--accent);
  }

  .bookmark-list {
    display: flex;
    flex-direction: column;
    gap: 0;
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--line);
    background: var(--panel-alpha);
  }

  .bookmark-row {
    position: relative;
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr);
    column-gap: 8px;
    row-gap: 12px;
    padding: 16px;
    border-bottom: 1px solid var(--line);
  }

  .bookmark-row:last-child {
    border-bottom: 0;
  }

  .bookmark-row::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 2px;
    background: transparent;
    transition: background-color var(--dur) var(--ease);
  }

  .bookmark-row:hover::before,
  .bookmark-row:focus-within::before,
  .bookmark-row.is-editing::before {
    background: var(--accent);
  }

  .bookmark-row:hover {
    background: color-mix(in srgb, var(--accent) 2.5%, transparent);
  }

  .bookmark-row.is-editing {
    background: color-mix(in srgb, var(--accent) 3.5%, transparent);
  }

  .row-index {
    grid-column: 1;
    color: var(--accent);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.08em;
    line-height: 1.8;
    font-variant-numeric: tabular-nums;
  }

  .row-main {
    grid-column: 2;
    min-width: 0;
  }

  .row-title-line {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  .row-title {
    display: inline;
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

  .row-title:hover {
    color: var(--accent);
    text-decoration-color: var(--accent);
  }

  .row-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }

  .row-foot {
    grid-column: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 12px;
  }

  .row-date {
    color: var(--dim);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.1em;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .row-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: flex-end;
  }

  .edit-form {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .edit-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .edit-label {
    color: var(--accent);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  .edit-grid {
    display: grid;
    grid-template-columns: minmax(0, 5fr) minmax(0, 4fr) minmax(0, 3fr);
    gap: 12px;
  }

  .edit-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .edit-hint {
    color: var(--dim);
    font-size: 10px;
    letter-spacing: 0.08em;
  }

  .edit-buttons {
    display: flex;
    gap: 8px;
    margin-left: auto;
  }

  @media (max-width: 780px) {
    .edit-grid {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }

    .edit-url {
      grid-column: 1 / -1;
    }
  }

  @media (max-width: 640px) {
    .list-toolbar {
      grid-template-columns: minmax(0, 1fr) 136px;
      gap: 8px;
    }

    .search-field .field-label {
      letter-spacing: 0.06em;
    }

    .sort-field .field-label {
      font-size: 0;
      gap: 0;
    }


    .bookmark-row {
      grid-template-columns: 28px minmax(0, 1fr);
      padding: 14px 12px;
    }

    .row-title {
      font-size: 15px;
    }

    .row-foot {
      flex-direction: column;
      align-items: flex-start;
    }

    .row-actions {
      width: 100%;
      justify-content: flex-start;
    }

    .edit-grid {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }

    .edit-url {
      grid-column: 1 / -1;
    }

    .edit-actions {
      align-items: center;
      flex-direction: row;
    }

    .edit-buttons {
      width: auto;
      margin-left: auto;
    }

    .edit-buttons .btn {
      flex: none;
    }

    .edit-options {
      gap: 8px 12px;
      margin-top: 4px;
    }

    .edit-options .inline-field {
      flex: 1 1 130px;
    }

    .edit-options .input-compact {
      flex: 1;
      min-width: 0;
    }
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

  .edit-options {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 16px;
    margin-top: 8px;
    font-size: 11px;
    color: var(--muted);
  }

  .inline-check,
  .inline-field {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
  }

  .inline-check input {
    width: 16px;
    height: 16px;
    accent-color: var(--accent);
  }

  .input-compact {
    min-height: 34px;
    min-width: 112px;
    padding: 4px 30px 4px 8px;
    font-size: 11px;
    width: auto;
  }

  /* Compact quick-access layout refresh */
  .bookmark-panel {
    gap: 8px;
  }

  .list-toolbar {
    grid-template-columns: minmax(0, 1fr) 140px auto auto;
    gap: 8px;
    align-items: end;
  }

  .list-toolbar .input {
    min-height: 38px;
    padding: 6px 10px;
    font-size: 12px;
  }

  .list-toolbar .sort-field select.input {
    padding-right: 32px;
  }

  .list-toolbar .search-input {
    padding-left: 32px;
  }

  .search-glyph {
    left: 10px;
  }

  .tag-filter {
    gap: 5px;
  }

  .tag-filter .chip {
    min-height: 28px;
    padding: 3px 8px;
    font-size: 10px;
  }

  .list-meta {
    min-height: 14px;
    font-size: 9px;
  }

  .bookmark-list {
    border: 0;
    border-top: 1px solid var(--line);
    background: transparent;
  }

  .bookmark-row {
    grid-template-columns: 24px minmax(0, 1fr) auto;
    column-gap: 6px;
    row-gap: 4px;
    padding: 8px 6px;
    align-items: start;
  }

  .row-index {
    font-size: 10px;
    line-height: 1.5;
    padding-top: 3px;
  }

  .row-main {
    grid-column: 2;
  }

  .row-title {
    font-size: 14px;
    line-height: 1.35;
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

  .row-foot {
    grid-column: 3;
    align-self: center;
    justify-content: flex-end;
  }

  .row-date {
    display: none;
  }

  .row-actions {
    gap: 4px;
    flex-wrap: nowrap;
  }

  .row-actions .btn {
    min-height: 30px;
    padding: 4px 7px;
    font-size: 9px;
    letter-spacing: 0.04em;
  }

  .row-flags {
    margin-top: 3px;
  }

  .bookmark-panel .empty-state {
    padding: 28px 12px;
  }

  @media (max-width: 820px) {
    .list-toolbar {
      grid-template-columns: minmax(0, 1fr) auto auto;
    }

    .list-toolbar .search-field {
      grid-column: 1 / -1;
    }

    .list-toolbar .sort-field {
      grid-column: 1;
      grid-row: 2;
    }

    .list-toolbar :global(.private-bar) {
      grid-column: 2;
      grid-row: 2;
      justify-self: end;
      align-self: end;
    }

    .list-toolbar :global(.view-switch) {
      grid-column: 3;
      grid-row: 2;
      align-self: end;
    }
  }

  @media (max-width: 640px) {
    .bookmark-row {
      grid-template-columns: 20px minmax(0, 1fr);
      padding: 8px 4px;
    }

    .row-title {
      font-size: 14px;
    }

    .row-foot {
      grid-column: 2;
      justify-content: flex-start;
      flex-direction: row;
      align-items: center;
      width: 100%;
      margin-top: 2px;
    }

    .row-actions {
      width: 100%;
      flex-wrap: wrap;
      justify-content: flex-start;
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

  .bookmark-list.is-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 8px;
    border-top: 0;
    background: transparent;
  }

  .bookmark-list.is-grid .bookmark-row {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 116px;
    padding: 10px 11px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--panel-translucent);
  }

  .bookmark-list.is-grid .bookmark-row:last-child {
    border-bottom: 1px solid var(--line);
  }

  .bookmark-list.is-grid .bookmark-row::before {
    display: none;
  }

  .bookmark-list.is-grid .row-index {
    display: none;
  }

  .bookmark-list.is-grid .row-main {
    width: 100%;
  }

  .bookmark-list.is-grid .row-title {
    font-size: 13px;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    text-wrap: balance;
  }

  .bookmark-list.is-grid .bookmark-row.is-editing {
    grid-column: 1 / -1;
    display: block;
    min-height: 0;
    padding: 12px;
    border-color: var(--accent-line);
    background: var(--panel);
  }

  .bookmark-list.is-grid .bookmark-row.is-editing .edit-form {
    width: 100%;
  }

  .bookmark-list.is-grid .row-foot {
    width: 100%;
    margin-top: auto;
    padding-top: 6px;
  }

  .bookmark-list.is-grid .row-actions {
    flex-wrap: wrap;
    justify-content: flex-start;
  }

  .bookmark-list.is-grid .row-actions .btn {
    min-height: 26px;
    padding: 3px 6px;
  }

  @media (max-width: 520px) {
    .bookmark-list.is-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 6px;
    }

    .bookmark-list.is-grid .bookmark-row {
      min-height: 0;
      padding: 8px;
    }

    .bookmark-list.is-grid .row-title {
      font-size: 12px;
    }

    .bookmark-list.is-grid .row-actions .btn {
      min-height: 26px;
      padding: 3px 5px;
      font-size: 9px;
    }
  }

  .row-flags:empty {
    display: none;
  }

  .bookmark-list.is-grid .row-flags {
    display: flex;
    min-height: 18px;
  }

  .row-title {
    font-size: 17px;
  }

  .bookmark-list.is-grid .row-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
    width: 100%;
  }

  .bookmark-list.is-grid .row-actions .btn {
    width: 100%;
  }

  @media (max-width: 640px) {
    .row-title {
      font-size: 16px;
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
    .bookmark-list.is-grid .row-title {
      font-size: 14px;
    }
  }

  @media (min-width: 641px) {
    .bookmark-list:not(.is-grid) .row-actions {
      display: grid;
      grid-template-columns: 64px 44px 46px 54px;
      gap: 4px;
    }

    .bookmark-list:not(.is-grid) .row-actions .btn {
      width: 100%;
      padding-left: 4px;
      padding-right: 4px;
    }
  }
</style>
