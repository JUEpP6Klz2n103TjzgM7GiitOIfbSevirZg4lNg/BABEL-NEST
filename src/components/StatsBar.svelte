<script lang="ts">
  import { app } from '../lib/store.svelte';
  import { t } from '../lib/i18n.svelte';

  const stats = $derived(app.visibleStats);

  function pad(value: number): string {
    return String(value).padStart(2, '0');
  }
</script>

<section class="stats" aria-label={t('k168')}>
  <div class="stat stat-accent">
    <span class="stat-label">{t('k150')}</span>
    <strong class="stat-value" data-testid="stat-bookmarks">{pad(stats.bookmarks)}</strong>
  </div>
  <div class="stat">
    <span class="stat-label">{t('k256')}</span>
    <strong class="stat-value" data-testid="stat-unread">{pad(stats.readingUnread)}</strong>
  </div>
  <div class="stat">
    <span class="stat-label">{t('k297')}</span>
    <strong class="stat-value" data-testid="stat-done">{pad(stats.readingDone)}</strong>
  </div>
  <div class="stat">
    <span class="stat-label">{t('k111')}</span>
    <strong class="stat-value" data-testid="stat-tags">{pad(stats.tags)}</strong>
  </div>
</section>

<style>
  .stats {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0;
    width: fit-content;
    max-width: 100%;
    margin: 2px 0 0;
    color: var(--dim);
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0;
    line-height: 1;
  }

  .stat {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
    padding: 2px 12px;
    border-left: 1px solid var(--line);
  }

  .stat:first-child {
    padding-left: 0;
    border-left: 0;
  }

  .stat-label {
    color: var(--dim);
    font-weight: 500;
  }

  .stat-value {
    color: var(--text);
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0;
    font-variant-numeric: tabular-nums;
  }

  .stat-accent .stat-value {
    color: var(--accent);
  }

  @media (max-width: 520px) {
    .stats {
      width: 100%;
      justify-content: space-between;
      font-size: 9px;
    }

    .stat {
      padding: 2px 8px;
    }

    .stat:last-child {
      padding-right: 0;
    }

    .stat-value {
      font-size: 12px;
    }
  }
</style>
