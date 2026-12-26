<script lang="ts">
  import { makeQrSvg } from '../lib/qr';

  let {
    text,
    caption = '',
    testid = undefined,
  }: { text: string; caption?: string; testid?: string } = $props();

  const svg = $derived(makeQrSvg(text));
</script>

<figure class="qr" data-qr-text={text} data-testid={testid}>
  <div class="qr-box">
    <span class="corner tl" aria-hidden="true"></span>
    <span class="corner tr" aria-hidden="true"></span>
    <span class="corner bl" aria-hidden="true"></span>
    <span class="corner br" aria-hidden="true"></span>
    <div class="qr-code">{@html svg}</div>
  </div>
  {#if caption}
    <figcaption>{caption}</figcaption>
  {/if}
</figure>

<style>
  .qr {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    width: 100%;
    max-width: 288px;
    margin: 0 auto;
  }

  .qr-box {
    position: relative;
    width: 100%;
    padding: 16px;
    background: #e4e4e4;
    border: 1px solid #e4e4e4;
  }

  .qr-code {
    display: block;
    width: 100%;
    aspect-ratio: 1 / 1;
    background: #ffffff;
  }

  .qr-code :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
    shape-rendering: crispEdges;
  }

  .corner {
    position: absolute;
    width: 16px;
    height: 16px;
    z-index: 1;
    pointer-events: none;
  }

  .tl {
    top: -4px;
    left: -4px;
    border-top: 2px solid var(--accent);
    border-left: 2px solid var(--accent);
  }

  .tr {
    top: -4px;
    right: -4px;
    border-top: 2px solid var(--accent);
    border-right: 2px solid var(--accent);
  }

  .bl {
    bottom: -4px;
    left: -4px;
    border-bottom: 2px solid var(--accent);
    border-left: 2px solid var(--accent);
  }

  .br {
    bottom: -4px;
    right: -4px;
    border-bottom: 2px solid var(--accent);
    border-right: 2px solid var(--accent);
  }

  figcaption {
    color: var(--muted);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    text-align: center;
  }

  figcaption::before {
    content: '▸ ';
    color: var(--accent);
  }
</style>
