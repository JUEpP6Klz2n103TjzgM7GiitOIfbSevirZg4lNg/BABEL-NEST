<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';
  import { EXPIRY_OPTIONS, expiresAtFromMinutes } from '../lib/expiry';
  import { extractClipboardUrl, parseTagInput } from '../lib/format';
  import { tap } from '../lib/tap';
  import TagSuggest from './TagSuggest.svelte';

  let url = $state('');
  let title = $state('');
  let tags = $state('');
  let hidden = $state(false);
  let expiryMinutes = $state(0);
  let detailsOpen = $state(false);
  let error = $state<string | null>(null);
  let urlInput: HTMLInputElement | undefined = $state();

  const selectedTags = $derived(parseTagInput(tags));
  let seenDraft = 0;

  $effect(() => {
    const draft = app.pendingAdd;
    if (!draft || draft.nonce === seenDraft) return;
    seenDraft = draft.nonce;
    url = draft.url;
    title = draft.title;
    tags = draft.tags;
    detailsOpen = Boolean(draft.title || draft.tags);
    error = null;
  });

  $effect(() => {
    if (app.privateView) hidden = true;
  });

  function clearError(): void {
    if (error) error = null;
  }

  function toggleTag(tag: string): void {
    tap();
    const current = parseTagInput(tags);
    const next = current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag].slice(0, 8);
    tags = next.join(', ');
    clearError();
  }

  async function pasteFromClipboard(): Promise<void> {
    tap();
    try {
      const pasted = extractClipboardUrl(await navigator.clipboard.readText());
      if (!pasted) {
        app.notify(t('k351'), 'info');
        return;
      }
      url = pasted;
      clearError();
      urlInput?.focus();
    } catch {
      app.notify(t('k350'), 'error');
    }
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    error = null;
    const result = app.addBookmark(url, title, parseTagInput(tags), {
      hidden,
      expiresAt: expiresAtFromMinutes(expiryMinutes),
    });
    if (!result.ok) {
      error = result.error ?? t('k303');
      return;
    }
    url = '';
    title = '';
    tags = '';
    expiryMinutes = 0;
    if (!app.privateView) hidden = false;
    detailsOpen = false;
    app.notify(t('k190'), 'ok');
    if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
      urlInput?.focus();
    }
  }
</script>

<form class="quick-add" onsubmit={submit} novalidate aria-label={t('k157')}>
  <div class="quick-row">
    <div class="field field-url">
      <div class="field-head">
        <label class="field-label" for="bookmark-url">URL</label>
        <button class="paste-btn" type="button" onclick={() => void pasteFromClipboard()} data-testid="bookmark-paste">{t('k349')}</button>
      </div>
      <input
        id="bookmark-url"
        bind:this={urlInput}
        class="input"
        type="text"
        inputmode="url"
        autocomplete="url"
        autocapitalize="off"
        spellcheck="false"
        placeholder="example.com/article"
        bind:value={url}
        oninput={clearError}
        data-testid="bookmark-url"
      />
    </div>
    <button class="btn btn-primary add-button" type="submit" data-testid="bookmark-submit">
      {t('k189')}
    </button>
  </div>

  <details class="add-details" bind:open={detailsOpen} data-testid="bookmark-details">
    <summary>{t('k295')}</summary>
    <div class="details-body">
      <div class="details-grid">
        <label class="field">
          <span class="field-label">{t('k109')}</span>
          <input
            class="input"
            type="text"
            autocomplete="off"
            placeholder={t('k275')}
            bind:value={title}
            oninput={clearError}
            data-testid="bookmark-title"
          />
        </label>
        <label class="field">
          <span class="field-label">{t('k111')}</span>
          <input
            class="input"
            type="text"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            placeholder="rust, wasm"
            bind:value={tags}
            oninput={clearError}
            data-testid="bookmark-tags"
          />
        </label>
      </div>

      <TagSuggest selected={selectedTags} onpick={toggleTag} />

      <div class="quick-flags">
        <label class="inline-check">
          <input type="checkbox" bind:checked={hidden} data-testid="bookmark-hidden" />
          <span>{t('k316')}</span>
        </label>
        <label class="inline-field">
          <span>{t('k285')}</span>
          <select class="input input-compact" bind:value={expiryMinutes} data-testid="bookmark-expiry">
            {#each EXPIRY_OPTIONS as option (option.minutes)}
              <option value={option.minutes}>{t(option.label)}</option>
            {/each}
          </select>
        </label>
      </div>
    </div>
  </details>

  {#if error}
    <p class="form-error" role="alert" data-testid="bookmark-form-error">{error}</p>
  {/if}
</form>

<style>
  .quick-add {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--panel-translucent);
  }

  .quick-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 8px;
    align-items: end;
  }

  .quick-row .input {
    min-height: 40px;
    padding: 7px 10px;
    font-size: 14px;
  }

  .field-label {
    margin-bottom: 2px;
    font-size: 10px;
    line-height: 1.2;
  }


  .field-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  .paste-btn {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font-size: 10px;
    line-height: 1.2;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .paste-btn:hover {
    color: var(--text);
  }

  .add-button {
    min-width: 76px;
    min-height: 40px;
    padding: 7px 16px;
  }

  .add-details summary {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 26px;
    padding: 2px 0;
    color: var(--muted);
    font-size: 11px;
    cursor: pointer;
    user-select: none;
    list-style: none;
  }

  .add-details summary::-webkit-details-marker {
    display: none;
  }

  .add-details summary::before {
    content: '+';
    color: var(--accent);
    font-weight: 700;
  }

  .add-details[open] summary::before {
    content: '−';
  }

  .details-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 6px;
  }

  .details-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    gap: 8px;
  }

  .details-grid .input {
    min-height: 38px;
    padding: 6px 10px;
    font-size: 13px;
  }

  .quick-flags {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    color: var(--muted);
    font-size: 10px;
  }

  .inline-check,
  .inline-field {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 28px;
    white-space: nowrap;
  }

  .inline-check input {
    width: 15px;
    height: 15px;
    accent-color: var(--accent);
  }

  .input-compact {
    min-height: 30px;
    min-width: 100px;
    padding: 3px 30px 3px 6px;
    font-size: 10px;
    width: auto;
  }

  .form-error {
    margin: 0;
  }

  @media (max-width: 520px) {
    .quick-add {
      padding: 7px 8px;
    }

    .quick-row .input {
      min-height: 38px;
      font-size: 13px;
    }

    .add-button {
      min-height: 38px;
    }

    .details-grid {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 6px;
    }

    .details-grid .input {
      font-size: 12px;
    }
  }
</style>
