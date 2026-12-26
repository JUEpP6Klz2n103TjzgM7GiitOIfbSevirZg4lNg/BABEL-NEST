<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { onMount } from 'svelte';
  import { tap } from '../lib/tap';

  let {
    initial,
    onapply,
    onclose,
    onsystem,
  }: {
    initial: string;
    onapply: (color: string) => void;
    onclose: () => void;
    onsystem?: () => void;
  } = $props();

  const PRESETS = [
    '#8ab4f8', '#60a5fa', '#38bdf8', '#22d3ee', '#2dd4bf', '#34d399',
    '#4ade80', '#a3e635', '#facc15', '#fbbf24', '#fb923c', '#f97316',
    '#f87171', '#ef4444', '#f472b6', '#e879f9', '#c084fc', '#a78bfa',
    '#818cf8', '#94a3b8', '#e5e7eb', '#f8fafc', '#d97706', '#dc2626',
  ];

  function clamp(value: number, min: number, max: number): number {
    return Math.min(max, Math.max(min, value));
  }

  function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, Math.round(l * 100)];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    return [Math.round(h * 60), Math.round(s * 100), Math.round(l * 100)];
  }

  function hslToHex(h: number, s: number, l: number): string {
    const sat = s / 100;
    const light = l / 100;
    const c = (1 - Math.abs(2 * light - 1)) * sat;
    const hp = (((h % 360) + 360) % 360) / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    let rgb = [0, 0, 0];
    if (hp < 1) rgb = [c, x, 0];
    else if (hp < 2) rgb = [x, c, 0];
    else if (hp < 3) rgb = [0, c, x];
    else if (hp < 4) rgb = [0, x, c];
    else if (hp < 5) rgb = [x, 0, c];
    else rgb = [c, 0, x];
    const m = light - c / 2;
    return `#${rgb
      .map((v) =>
        Math.round(clamp((v + m) * 255, 0, 255))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
  }

  function parseHex(value: string): [number, number, number] | null {
    const match = /^#?([0-9a-fA-F]{6})$/.exec(value.trim());
    if (!match) return null;
    const n = parseInt(match[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function previewInk(color: string): string {
    const rgb = parseHex(color);
    if (!rgb) return '#0b1220';
    const linear = rgb.map((value) => {
      const channel = value / 255;
      return channel <= 0.03928 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4);
    });
    const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    return luminance > 0.22 ? '#0b1220' : '#ffffff';
  }

  // svelte-ignore state_referenced_locally
  const startRgb = parseHex(initial) ?? [138, 180, 248];
  const startHsl = rgbToHsl(startRgb[0], startRgb[1], startRgb[2]);
  let hue = $state(startHsl[0]);
  let sat = $state(startHsl[1]);
  let light = $state(startHsl[2]);
  // svelte-ignore state_referenced_locally
  let hex = $state(hslToHex(hue, sat, light));
  const validHex = $derived(parseHex(hex) !== null);

  function updateFromHsl(): void {
    hex = hslToHex(hue, sat, light);
  }

  function pick(color: string): void {
    tap();
    const rgb = parseHex(color);
    if (!rgb) return;
    const next = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    hue = next[0];
    sat = next[1];
    light = next[2];
    hex = color.toLowerCase();
  }

  function onHexInput(input: HTMLInputElement): void {
    const digits = input.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6).toLowerCase();
    if (input.value !== digits) input.value = digits;
    hex = `#${digits}`;
    const rgb = parseHex(hex);
    if (!rgb) return;
    const next = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    hue = next[0];
    sat = next[1];
    light = next[2];
  }

  onMount(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onclose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
</script>

<div
  class="picker-overlay"
  role="presentation"
  onclick={(event) => {
    if (event.target === event.currentTarget) onclose();
  }}
>
  <div class="picker-card" role="dialog" aria-modal="true" aria-labelledby="picker-title" data-testid="color-picker">
    <header class="picker-head">
      <div>
        <span class="eyebrow">{t('k221')}</span>
        <h3 id="picker-title">{t('k79')}</h3>
      </div>
      <button class="picker-close" type="button" onclick={() => { tap(); onclose(); }} aria-label={t('k313')} data-testid="color-cancel">×</button>
    </header>

    <div class="preview-row">
      <div class="preview-swatch" style={`--preview:${hex};--preview-ink:${previewInk(hex)}`}>
        <span>BABEL NEST</span>
      </div>
      <div class="preview-meta">
        <span class="preview-label">{t('k310')}</span>
        <div class="hex-row">
          <span class="hex-dot" style={`--preview:${hex}`}></span>
          <span class="hex-code">
            <span class="hex-hash" aria-hidden="true">#</span>
            <input
              class="hex-input"
              type="text"
              value={hex.slice(1)}
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              aria-label={t('k2')}
              oninput={(event) => onHexInput(event.currentTarget)}
              data-testid="color-hex"
            />
          </span>
        </div>
      </div>
    </div>

    <div class="sliders">
      <label class="slider-row">
        <span>{t('k288')}</span>
        <input class="hue-slider" type="range" min="0" max="360" value={hue} oninput={(event) => { hue = Number(event.currentTarget.value); updateFromHsl(); }} />
      </label>
      <label class="slider-row">
        <span>{t('k326')}</span>
        <input
          class="sat-slider"
          type="range"
          min="0"
          max="100"
          value={sat}
          style={`--h:${hue};--l:${light}%`}
          oninput={(event) => { sat = Number(event.currentTarget.value); updateFromHsl(); }}
        />
      </label>
      <label class="slider-row">
        <span>{t('k245')}</span>
        <input
          class="light-slider"
          type="range"
          min="8"
          max="92"
          value={light}
          style={`--h:${hue};--s:${sat}%`}
          oninput={(event) => { light = Number(event.currentTarget.value); updateFromHsl(); }}
        />
      </label>
    </div>

    <div class="preset-head">{t('k161')}</div>
    <div class="preset-grid" role="group" aria-label={t('k162')}>
      {#each PRESETS as color (color)}
        <button
          class={{ 'preset-dot': true, 'is-active': hex.toLowerCase() === color }}
          type="button"
          style={`--swatch:${color}`}
          onclick={() => pick(color)}
          aria-label={t('k97', { color })}
          aria-pressed={hex.toLowerCase() === color}
          data-testid="color-preset"
        ></button>
      {/each}
    </div>

    <div class="picker-actions">
      {#if onsystem}
        <button class="btn btn-sm system-btn" type="button" onclick={() => { tap(); onsystem?.(); }} data-testid="color-system">
          {t('k278')}
        </button>
      {/if}
      <button class="btn btn-sm btn-ghost" type="button" onclick={() => { tap(); onclose(); }}>{t('k98')}</button>
      <button class="btn btn-sm btn-primary" type="button" disabled={!validHex} onclick={() => { tap(); if (parseHex(hex)) onapply(hslToHex(hue, sat, light)); }} data-testid="color-apply">{t('k308')}</button>
    </div>
  </div>
</div>

<style>
  .picker-overlay {
    position: fixed;
    inset: 0;
    z-index: 120;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: var(--overlay);
  }

  .picker-card {
    display: flex;
    flex-direction: column;
    gap: 14px;
    width: min(430px, 100%);
    max-height: calc(100dvh - 32px);
    overflow-y: auto;
    padding: 18px;
    border: 1px solid var(--line);
    border-radius: 20px;
    background: var(--panel-solid);
    box-shadow: 0 28px 90px rgba(0, 0, 0, 0.55);
  }

  .picker-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .eyebrow {
    color: var(--accent);
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  .picker-head h3 {
    margin: 2px 0 0;
    color: var(--text);
    font-size: 18px;
    font-weight: 800;
  }

  .picker-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    border: 1px solid var(--line);
    border-radius: 10px;
    color: var(--muted);
    font-size: 19px;
    line-height: 1;
  }

  .preview-row {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 12px;
    align-items: stretch;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--bg-deep);
  }

  .preview-swatch {
    display: flex;
    align-items: flex-end;
    min-height: 74px;
    padding: 10px;
    border-radius: 11px;
    background: var(--preview);
    color: var(--preview-ink, #0b1220);
    font-size: 11px;
    font-weight: 900;
    letter-spacing: 0.04em;
  }

  .preview-meta {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 5px;
    min-width: 112px;
  }

  .preview-label {
    color: var(--muted);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .hex-row {
    display: flex;
    align-items: center;
    gap: 5px;
    width: 118px;
    padding: 4px 6px;
    border: 1px solid var(--line-strong);
    border-radius: 9px;
    background: var(--input-bg);
  }

  .hex-dot {
    width: 16px;
    height: 16px;
    flex: none;
    border: 1px solid rgba(0, 0, 0, 0.25);
    border-radius: 50%;
    background: var(--preview);
  }

  .hex-code {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 1px;
    min-width: 0;
  }

  .hex-hash {
    flex: none;
    color: var(--muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    font-weight: 700;
    line-height: 1;
    user-select: none;
  }

  .hex-input {
    flex: 1;
    width: 100%;
    min-width: 0;
    padding: 0;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--text);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 12px;
    font-weight: 700;
  }

  .sliders {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .slider-row {
    display: grid;
    grid-template-columns: 64px minmax(0, 1fr);
    gap: 10px;
    align-items: center;
    color: var(--muted);
    font-size: 11px;
    font-weight: 700;
  }

  .slider-row input[type='range'] {
    width: 100%;
    height: 10px;
    margin: 0;
    border-radius: 999px;
    appearance: none;
    -webkit-appearance: none;
    outline: none;
    cursor: pointer;
  }

  .slider-row input[type='range']::-webkit-slider-thumb {
    width: 22px;
    height: 22px;
    border: 3px solid var(--panel-solid);
    border-radius: 50%;
    background: var(--text);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
    -webkit-appearance: none;
  }

  .slider-row input[type='range']::-moz-range-thumb {
    width: 18px;
    height: 18px;
    border: 3px solid var(--panel-solid);
    border-radius: 50%;
    background: var(--text);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
  }

  .hue-slider {
    background: linear-gradient(
      90deg,
      #ff0000 0%,
      #ffff00 17%,
      #00ff00 33%,
      #00ffff 50%,
      #0000ff 67%,
      #ff00ff 83%,
      #ff0000 100%
    );
  }

  .sat-slider {
    background: linear-gradient(90deg, hsl(var(--h), 0%, var(--l)), hsl(var(--h), 100%, var(--l)));
  }

  .light-slider {
    background: linear-gradient(
      90deg,
      hsl(var(--h), var(--s), 0%),
      hsl(var(--h), var(--s), 50%),
      hsl(var(--h), var(--s), 100%)
    );
  }

  .preset-head {
    color: var(--muted);
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.1em;
    text-transform: uppercase;
  }

  .preset-grid {
    display: grid;
    grid-template-columns: repeat(8, minmax(0, 1fr));
    gap: 8px;
  }

  .preset-dot {
    aspect-ratio: 1 / 1;
    width: 100%;
    border: 2px solid var(--panel-solid);
    border-radius: 50%;
    background: var(--swatch);
    box-shadow: 0 0 0 1px var(--line-strong);
  }

  .preset-dot.is-active {
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }

  .picker-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 2px;
  }

  .system-btn {
    margin-right: auto;
    border-color: var(--accent-line);
    color: var(--accent);
  }

  .picker-actions .btn {
    min-width: 84px;
    min-height: 38px;
  }

  @media (max-width: 640px) {
    .picker-overlay {
      align-items: flex-end;
      padding: 0;
    }

    .picker-card {
      width: 100%;
      max-height: 92dvh;
      border-radius: 22px 22px 0 0;
      border-bottom: 0;
      padding: 18px 16px calc(18px + env(safe-area-inset-bottom, 0px));
    }

    .picker-actions .system-btn {
      width: 100%;
      margin-right: 0;
    }

    .picker-actions .btn:not(.system-btn) {
      flex: 1;
    }
  }
</style>
