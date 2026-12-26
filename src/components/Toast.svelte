<script lang="ts">
  import { app } from '../lib/store.svelte';
  import { t } from '../lib/i18n.svelte';
  import { tap } from '../lib/tap';

</script>

<div class="toast-stack" aria-live="polite" aria-atomic="false">
  {#each app.toasts as toast (toast.id)}
    <div class="toast {toast.tone}" role={toast.tone === 'error' ? 'alert' : 'status'}>
      <span class="toast-dot" aria-hidden="true"></span>
      <span class="toast-message">{toast.message}</span>
      <button
        class="toast-close"
        type="button"
        aria-label={t('k307')}
        onclick={() => {
          tap();
          app.dismissToast(toast.id);
        }}
      >
        ×
      </button>
    </div>
  {/each}
</div>

<style>
  .toast-stack {
    position: fixed;
    right: 16px;
    bottom: calc(16px + env(safe-area-inset-bottom, 0px));
    z-index: 100;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
    width: min(420px, calc(100vw - 32px));
    pointer-events: none;
  }

  .toast {
    display: flex;
    align-items: flex-start;
    gap: 9px;
    width: 100%;
    padding: 10px 10px 10px 12px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--panel-solid);
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.3);
    color: var(--text);
    font-size: 12px;
    line-height: 1.55;
    pointer-events: auto;
  }

  .toast-dot {
    flex: none;
    width: 7px;
    height: 7px;
    margin-top: 5px;
    border-radius: 50%;
    background: var(--accent);
  }

  .toast-message {
    flex: 1;
    min-width: 0;
    padding-top: 1px;
    word-break: break-word;
  }

  .toast-close {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    margin: -3px -2px 0 0;
    border: 1px solid transparent;
    color: var(--muted);
    font-size: 16px;
    line-height: 1;
  }

  .toast-close:hover {
    border-color: var(--line-strong);
    color: var(--text);
  }

  .toast.error {
    border-color: var(--danger-line);
    background: color-mix(in srgb, var(--danger) 8%, var(--panel-solid));
  }

  .toast.error .toast-dot {
    background: var(--danger);
  }

  .toast.info .toast-dot {
    background: var(--muted);
  }

  @media (max-width: 720px) {
    .toast-stack {
      right: 12px;
      bottom: calc(12px + env(safe-area-inset-bottom, 0px));
      left: 12px;
      width: auto;
      align-items: stretch;
    }
  }
</style>
