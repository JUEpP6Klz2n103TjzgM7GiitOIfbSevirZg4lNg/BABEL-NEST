<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';
  import { tap } from '../lib/tap';

  let unlockOpen = $state(false);
  let password = $state('');
  let error = $state<string | null>(null);
  let busy = $state(false);

  const hiddenCount = $derived.by(() => {
    const now = Date.now();
    let count = 0;
    for (const item of [...app.snapshot.bookmarks, ...app.snapshot.reading]) {
      if (app.meta[item.id]?.hidden && !app.isExpired(item.id, now)) count += 1;
    }
    return count;
  });

  function openUnlock(): void {
    tap();
    app.clearToasts();
    if (app.privateView) {
      app.lockPrivateView();
      return;
    }
    if (!app.hasPrivacyProtection) {
      app.openPrivateView();
      return;
    }
    password = '';
    error = null;
    unlockOpen = true;
  }

  async function submitPassword(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    if (!password) {
      error = t('k144');
      return;
    }
    busy = true;
    error = null;
    try {
      const ok = await app.unlockPrivateWithPassword(password);
      if (!ok) {
        error = t('k142');
        password = '';
        return;
      }
      unlockOpen = false;
      password = '';
      app.openPrivateView();
    } finally {
      busy = false;
    }
  }

  async function useBiometric(): Promise<void> {
    if (busy) return;
    busy = true;
    error = null;
    try {
      const ok = await app.unlockPrivateWithBiometric();
      if (!ok) {
        error = t('k137');
        return;
      }
      unlockOpen = false;
      password = '';
      app.openPrivateView();
    } finally {
      busy = false;
    }
  }

  function cancel(): void {
    tap();
    unlockOpen = false;
    password = '';
    error = null;
  }
</script>

<div class="private-bar">
  <button
    class={{ btn: true, 'btn-sm': true, 'btn-primary': !app.privateView, 'btn-private': !app.privateView }}
    type="button"
    onclick={openUnlock}
    aria-pressed={app.privateView}
    title={app.privateView ? t('k321') : undefined}
    data-testid="private-toggle"
  >
    {#if app.privateView}
      {t('k306')}
    {:else if app.hasPrivacyProtection}
      {t('k325')}
    {:else}
      {t('k317', { n: hiddenCount })}
    {/if}
  </button>
</div>

{#if unlockOpen}
  <div class="unlock-overlay" role="presentation">
    <div
      class="unlock-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unlock-title"
      data-testid="private-unlock"
    >
      <header class="unlock-head">
        <span class="eyebrow">{t('k319')}</span>
        <h3 id="unlock-title">{t('k322')}</h3>
      </header>
      {#if app.hasPrivacyPassword}
        <form class="unlock-body" onsubmit={submitPassword}>
          <label class="field">
            <span class="field-label">{t('k141')}</span>
            <input
              class="input"
              type="password"
              autocomplete="current-password"
              bind:value={password}
              oninput={() => (error = null)}
              data-testid="private-password"
            />
          </label>
          {#if error}<p class="form-error" role="alert" data-testid="private-unlock-error">{error}</p>{/if}
          <div class="unlock-actions">
            <button class="btn btn-primary btn-sm" type="submit" disabled={busy} data-testid="private-unlock-submit">
              {t('k290')}
            </button>
            {#if app.hasPrivacyBiometric}
              <button
                class="btn btn-sm"
                type="button"
                onclick={() => void useBiometric()}
                disabled={busy}
                data-testid="private-biometric"
              >
                {t('k135')}
              </button>
            {/if}
            <button class="btn btn-sm" type="button" onclick={cancel}>{t('k98')}</button>
          </div>
        </form>
      {:else if app.hasPrivacyBiometric}
        <div class="unlock-body">
          {#if error}<p class="form-error" role="alert" data-testid="private-unlock-error">{error}</p>{/if}
          <div class="unlock-actions">
            <button
              class="btn btn-primary btn-sm"
              type="button"
              onclick={() => void useBiometric()}
              disabled={busy}
              data-testid="private-biometric"
            >
              {t('k136')}
            </button>
            <button class="btn btn-sm" type="button" onclick={cancel}>{t('k98')}</button>
          </div>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .private-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .private-bar .btn {
    width: 112px;
    min-height: 38px;
    padding: 5px 8px;
    font-size: 10px;
    line-height: 1.2;
    white-space: nowrap;
    justify-content: center;
  }

  .btn-private {
    border-color: var(--line);
    background: transparent;
    color: var(--text);
  }

  .unlock-overlay {
    position: fixed;
    inset: 0;
    z-index: 110;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: var(--overlay);
  }

  .unlock-dialog {
    width: min(420px, 100%);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--panel-solid);
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.45);
  }

  .unlock-head {
    padding: 16px 18px 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .unlock-head h3 {
    font-size: 16px;
    color: var(--text);
  }

  .unlock-body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px 18px 18px;
  }

  .unlock-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
</style>
