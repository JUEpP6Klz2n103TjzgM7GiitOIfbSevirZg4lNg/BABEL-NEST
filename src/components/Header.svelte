<script lang="ts">
  import { app } from '../lib/store.svelte';
  import { t } from '../lib/i18n.svelte';
  import { tap } from '../lib/tap';

  let { onopen, onset }: { onopen: () => void; onset: () => void } = $props();

  const syncState = $derived.by(() => {
    if (!app.sync.keyCode) return { label: 'SETUP', className: 'idle' };
    switch (app.sync.status) {
      case 'online':
        return { label: 'ONLINE', className: 'live' };
      case 'offline':
        return { label: 'OFFLINE', className: 'busy' };
      case 'error':
        return { label: 'ERROR', className: 'error' };
      default:
        return { label: 'SETUP', className: 'idle' };
    }
  });

  function openSync(): void {
    tap();
    onopen();
  }

  function openSettings(): void {
    tap();
    onset();
  }

  function reloadApp(): void {
    tap();
    location.reload();
  }
</script>

<header
  class="topbar"
  data-testid="app-topbar"
  data-standalone={app.standalone ? 'true' : 'false'}
  data-offline-ready={app.swStatus === 'ready' && app.offlineReady ? 'true' : 'false'}
  data-online={app.online ? 'true' : 'false'}
>
  <div class="topbar-inner">
    <div class="top-brand">
      <span class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 32 32" focusable="false">
          <path d="M10 4h12a2 2 0 0 1 2 2v21l-8-5-8 5V6a2 2 0 0 1 2-2z" fill="currentColor"></path>
          <path d="M12 10h8M12 14h8M12 18h5" fill="none" stroke="var(--bg)" stroke-width="1.8" stroke-linecap="round"></path>
        </svg>
      </span>
      <span class="brand-name">BABEL <span>NEST</span></span>
    </div>

    <div class="top-actions">
      {#if !app.online}
        <span class="net-offline" data-testid="net-offline">OFFLINE</span>
      {/if}
      <button
        class={{ 'top-sync': true, 'is-live': syncState.className === 'live', 'is-offline': syncState.className === 'busy', 'is-error': syncState.className === 'error' }}
        type="button"
        onclick={openSync}
        aria-label={t('k215', { state: syncState.label })}
        data-testid="open-sync"
        data-sync-status={app.sync.status}
        data-sync-pending={app.sync.pendingCount}
        data-sync-key={app.sync.keyCode ? 'set' : 'none'}
      >
        <i class="dot {syncState.className}" aria-hidden="true"></i>
        <span class="sync-trigger-state">{syncState.label}</span>
      </button>
      <button
        class="top-icon"
        type="button"
        onclick={reloadApp}
        aria-label={t('k81')}
        title={t('k198')}
        data-testid="reload-app"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"></path>
        </svg>
      </button>
      <button
        class="top-icon"
        type="button"
        onclick={openSettings}
        aria-label={t('k294')}
        data-testid="open-settings"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M4 6h16M4 12h16M4 18h16"></path>
          <circle cx="9" cy="6" r="2"></circle>
          <circle cx="15" cy="12" r="2"></circle>
          <circle cx="8" cy="18" r="2"></circle>
        </svg>
      </button>
    </div>
  </div>
</header>

<style>
  .topbar {
    position: sticky;
    top: 0;
    z-index: 60;
    padding-top: env(safe-area-inset-top, 0px);
    border-bottom: 1px solid var(--line);
    background: var(--header-bg);
  }

  .topbar-inner {
    display: flex;
    align-items: center;
    gap: 16px;
    width: min(1120px, 100%);
    min-height: 52px;
    margin: 0 auto;
    padding: 6px 20px;
  }

  .top-brand {
    display: flex;
    align-items: center;
    gap: 9px;
    flex: none;
    min-width: 0;
  }

  .brand-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--accent-line);
    background: var(--brand-bg);
    color: var(--accent);
  }

  .brand-mark svg {
    width: 17px;
    height: 17px;
    display: block;
  }

  .brand-name {
    color: var(--text);
    font-size: 15px;
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1;
    white-space: nowrap;
  }

  .brand-name span {
    color: var(--accent);
  }

  .top-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: none;
    margin-left: auto;
  }

  .net-offline {
    display: inline-flex;
    align-items: center;
    min-height: 30px;
    padding: 3px 7px;
    border: 1px solid var(--danger-line);
    background: var(--danger-wash);
    color: var(--danger);
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.08em;
  }

  .top-sync,
  .top-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    padding: 0 10px;
    border-radius: var(--radius-pill);
    border: 1px solid var(--line);
    background: transparent;
    color: var(--muted);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.04em;
  }

  .top-icon {
    width: 34px;
    padding: 0;
  }

  .top-sync:hover,
  .top-icon:hover {
    border-color: var(--line-strong);
    background: var(--panel-raised);
    color: var(--text);
  }

  .top-sync.is-live {
    border-color: color-mix(in srgb, #34c759 48%, transparent);
    color: #4ade80;
  }

  .top-sync.is-offline,
  .top-sync.is-error {
    border-color: var(--danger-line);
    color: var(--danger);
  }

  .top-icon svg {
    width: 16px;
    height: 16px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    display: block;
  }

  .dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    flex: none;
    background: var(--dim);
  }

  .dot.live {
    background: #34c759;
    box-shadow: 0 0 8px rgba(52, 199, 89, 0.65);
  }

  .dot.busy {
    background: #ef4444;
    box-shadow: 0 0 8px rgba(239, 68, 68, 0.6);
  }

  .dot.error {
    background: var(--danger);
    box-shadow: 0 0 8px color-mix(in srgb, var(--danger) 55%, transparent);
  }

  @media (max-width: 520px) {
    .topbar-inner {
      padding: 5px 12px;
      gap: 8px;
      min-height: 46px;
    }

    .brand-name {
      font-size: 14px;
    }

    .brand-mark {
      width: 24px;
      height: 24px;
    }

    .top-sync {
      height: 32px;
      padding: 0 9px;
      font-size: 9px;
    }

    .top-icon {
      width: 32px;
      height: 32px;
    }
  }

  @media (max-width: 360px) {
    .topbar-inner {
      padding: 5px 10px;
      gap: 4px;
    }

    .top-brand {
      gap: 6px;
    }

    .brand-mark {
      width: 22px;
      height: 22px;
    }

    .brand-name {
      font-size: 13px;
    }

    .top-actions {
      gap: 4px;
    }

    .net-offline {
      min-height: 28px;
      padding: 2px 5px;
      font-size: 8px;
      letter-spacing: 0.04em;
    }

    .top-sync {
      height: 30px;
      padding: 0 7px;
      gap: 4px;
      font-size: 8px;
    }

    .top-icon {
      width: 30px;
      height: 30px;
    }
  }
</style>
