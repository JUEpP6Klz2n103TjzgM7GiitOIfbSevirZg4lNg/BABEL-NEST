<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  export type ViewMode = 'list' | 'grid';

  let {
    mode,
    onchange,
    prefix,
  }: {
    mode: ViewMode;
    onchange: (mode: ViewMode) => void;
    prefix: string;
  } = $props();
</script>

<div class="view-switch" role="group" aria-label={t('k289')}>
  <button
    class={{ 'is-active': mode === 'list' }}
    type="button"
    onclick={() => onchange('list')}
    aria-label={t('k169')}
    aria-pressed={mode === 'list'}
    title={t('k169')}
    data-testid={`${prefix}-view-list`}
  >
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <path d="M3 5h14M3 10h14M3 15h14"></path>
    </svg>
  </button>
  <button
    class={{ 'is-active': mode === 'grid' }}
    type="button"
    onclick={() => onchange('grid')}
    aria-label={t('k99')}
    aria-pressed={mode === 'grid'}
    title={t('k99')}
    data-testid={`${prefix}-view-grid`}
  >
    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
      <rect x="3" y="3" width="5.5" height="5.5"></rect>
      <rect x="11.5" y="3" width="5.5" height="5.5"></rect>
      <rect x="3" y="11.5" width="5.5" height="5.5"></rect>
      <rect x="11.5" y="11.5" width="5.5" height="5.5"></rect>
    </svg>
  </button>
</div>

<style>
  .view-switch {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    flex: none;
  }

  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 38px;
    border-radius: var(--radius-sm);
    color: var(--dim);
  }

  button:hover {
    color: var(--text);
  }

  button.is-active {
    background: var(--panel-raised);
    color: var(--accent);
  }

  svg {
    width: 18px;
    height: 18px;
    display: block;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
  }

  rect {
    rx: 1;
  }
</style>
