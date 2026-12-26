<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';

  let {
    selected,
    onpick,
  }: {
    selected: string[];
    onpick: (tag: string) => void;
  } = $props();

  const suggestions = $derived(app.availableTags(app.privateView).slice(0, 16));
</script>

{#if suggestions.length > 0}
  <div class="tag-suggest" role="group" aria-label={t('k243')}>
    <span class="suggest-label">{t('k122')}</span>
    <div class="suggest-chips">
      {#each suggestions as tag (tag)}
        <button
          class={{ chip: true, 'is-active': selected.includes(tag) }}
          type="button"
          onclick={() => onpick(tag)}
          aria-pressed={selected.includes(tag)}
          data-testid="tag-suggest"
        >
          #{tag}
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .tag-suggest {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 6px;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
  }

  .suggest-label {
    flex: none;
    color: var(--dim);
    font-size: 10px;
    font-weight: 500;
    margin-right: 2px;
    white-space: nowrap;
  }

  .suggest-chips {
    display: flex;
    flex-wrap: nowrap;
    gap: 6px;
    min-width: 0;
    overflow-x: auto;
    padding-bottom: 1px;
    scrollbar-width: none;
  }

  .suggest-chips::-webkit-scrollbar {
    display: none;
  }

  .suggest-chips .chip {
    flex: none;
  }

  .chip {
    min-height: 28px;
    padding: 3px 9px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--muted);
    font-family: inherit;
    font-size: 10px;
    line-height: 1.2;
  }

  .chip:hover,
  .chip.is-active {
    border-color: var(--accent-line);
    color: var(--accent);
    background: var(--accent-wash);
  }
</style>
