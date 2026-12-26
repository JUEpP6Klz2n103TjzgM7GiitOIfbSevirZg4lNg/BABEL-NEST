<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { onMount } from 'svelte';
  import { app } from '../lib/store.svelte';
  import { copyUrl, nativeShare, resolveShareUrl } from '../lib/shortlink';
  import { downloadQrPng } from '../lib/qr';
  import { tap } from '../lib/tap';
  import QrCode from './QrCode.svelte';

  const target = app.shareTarget!;
  let shareUrl = $state(target.url);
  let notice = $state('');

  onMount(() => {
    let alive = true;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        app.closeShare();
      }
    };
    window.addEventListener('keydown', onKey);
    void resolveShareUrl(target.url).then((url) => {
      if (alive) shareUrl = url;
    });
    return () => {
      alive = false;
      window.removeEventListener('keydown', onKey);
    };
  });

  async function share(): Promise<void> {
    tap();
    const result = await nativeShare(shareUrl);
    if (result === 'copied') notice = t('k39');
    else if (result === 'failed') notice = t('k194');
  }

  async function copy(): Promise<void> {
    tap();
    notice = (await copyUrl(shareUrl)) ? t('k39') : t('k107');
  }

  function savePng(): void {
    tap();
    downloadQrPng(shareUrl, 'babel-nest-qr.png');
    notice = t('k37');
  }
</script>

<div
  class="share-overlay"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) app.closeShare();
  }}
>
  <div class="share-dialog" role="dialog" aria-modal="true" aria-label={t('k192')} data-testid="share-dialog">
    <header class="share-head">
      <div>
        <span class="eyebrow">{t('k192')}</span>
        <strong>{target.title}</strong>
      </div>
      <button class="share-close" type="button" onclick={() => { tap(); app.closeShare(); }} aria-label={t('k195')} data-testid="share-close">×</button>
    </header>
    <QrCode text={shareUrl} testid="share-qr" />
    <p class="share-url" data-testid="share-url">{shareUrl}</p>
    {#if notice}<p class="share-notice" role="status">{notice}</p>{/if}
    <div class="share-actions">
      <button class="btn btn-sm btn-primary" type="button" onclick={() => void share()} data-testid="share-native">{t('k192')}</button>
      <button class="btn btn-sm" type="button" onclick={() => void copy()} data-testid="share-copy">{t('k103')}</button>
      <button class="btn btn-sm" type="button" onclick={savePng} data-testid="share-save-png">{t('k267')}</button>
    </div>
  </div>
</div>

<style>
  .share-overlay {
    position: fixed;
    inset: 0;
    z-index: 110;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: var(--overlay);
    overflow-y: auto;
  }

  .share-dialog {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(380px, 100%);
    padding: 16px;
    border: 1px solid var(--line);
    border-radius: 16px;
    background: var(--panel-solid);
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.45);
  }

  .share-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  .share-head > div {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .eyebrow {
    color: var(--accent);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  .share-head strong {
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .share-close {
    flex: none;
    width: 32px;
    height: 32px;
    border: 1px solid var(--line);
    border-radius: 9px;
    color: var(--muted);
    font-size: 18px;
    line-height: 1;
  }

  .share-url {
    margin: 0;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: 8px;
    background: var(--bg-deep);
    color: var(--muted);
    font-size: 10px;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .share-notice {
    margin: 0;
    color: var(--accent);
    font-size: 11px;
    font-weight: 600;
  }

  .share-actions {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .share-actions .btn {
    min-height: 38px;
    padding: 6px 8px;
  }
</style>
