<script lang="ts">
  import { onMount } from 'svelte';
  import { app, type ThemeMode } from '../lib/store.svelte';
  import { i18n, t } from '../lib/i18n.svelte';
  import { tap } from '../lib/tap';
  import { CLIENT_CERT_SHA256, CLIENT_PACKAGE } from '../lib/client-info';
  import ColorPicker from './ColorPicker.svelte';
  import {
    buildBrowserBookmarkHtml,
    decryptBackupData,
    downloadTextFile,
    encryptBackupData,
    generateBackupPassword,
    isEncryptedBackup,
    parseBackupJson,
    parseBrowserBookmarkHtml,
    serializeBackup,
    type EncryptedBackup,
    type NeonmarkBackup,
  } from '../lib/backup';

  let { onclose }: { onclose: () => void } = $props();

  const THEMES: Array<{ id: ThemeMode; label: string }> = [
    { id: 'default', label: 'k126' },
    { id: 'dark', label: 'k124' },
    { id: 'light', label: 'k166' },
    { id: 'black', label: 'k223' },
  ];
  const ACCENTS = ['#8ab4f8', '#38bdf8', '#a78bfa', '#f472b6', '#f59e0b', '#ef4444', '#e5e7eb'];
  const isAndroid = /Android/i.test(navigator.userAgent);
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

  let panelEl: HTMLDivElement | undefined = $state();
  let previousFocus: HTMLElement | null = null;

  // Privacy settings
  let newPassword = $state('');
  let confirmPassword = $state('');
  let privacyError = $state<string | null>(null);
  let privacyMessage = $state<string | null>(null);
  let privacyBusy = $state(false);
  let passwordArm = $state(false);
  let biometricArm = $state(false);
  const RESET_LABELS = ['k311', 'k258', 'k228'];
  let resetStep = $state(0);
  let resetBusy = $state(false);
  let resetTimer: ReturnType<typeof setTimeout> | undefined;
  let accentPickerOpen = $state(false);
  let clientInfoOpen = $state(false);
  let clientCopied = $state(false);
  let clientCopyTimer: ReturnType<typeof setTimeout> | undefined;

  // Backup / migration
  let backupMode = $state<'plain' | 'encrypted'>('plain');
  let passwordMode = $state<'auto' | 'custom'>('auto');
  let customPassword = $state('');
  let generatedPassword = $state('');
  let backupMessage = $state<string | null>(null);
  let backupError = $state<string | null>(null);
  let backupBusy = $state(false);
  let pendingBackup = $state<{
    fileName: string;
    value: NeonmarkBackup | EncryptedBackup;
  } | null>(null);
  let importPassword = $state('');
  let importMessage = $state<string | null>(null);
  let importError = $state<string | null>(null);
  let importBusy = $state(false);
  let browserInput: HTMLInputElement | undefined = $state();

  function stamp(): string {
    return new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  }

  function buildBackupData(): NeonmarkBackup {
    const now = Date.now();
    return {
      format: 'neonmark-backup',
      version: 1,
      exportedAt: now,
      bookmarks: app.snapshot.bookmarks
        .filter((item) => !app.isExpired(item.id, now))
        .map((item) => {
          const meta = app.meta[item.id];
          return {
            url: item.url,
            title: item.title,
            tags: item.tags,
            createdAt: item.createdAt,
            hidden: meta?.hidden === true,
            ...(typeof meta?.expiresAt === 'number' && meta.expiresAt > 0
              ? { expiresAt: meta.expiresAt }
              : {}),
          };
        }),
      reading: app.snapshot.reading
        .filter((item) => !app.isExpired(item.id, now))
        .map((item) => {
          const meta = app.meta[item.id];
          return {
            url: item.url,
            title: item.title,
            tags: meta?.tags ?? [],
            addedAt: item.addedAt,
            completedAt: item.completedAt,
            hidden: meta?.hidden === true,
            ...(typeof meta?.expiresAt === 'number' && meta.expiresAt > 0
              ? { expiresAt: meta.expiresAt }
              : {}),
          };
        }),
    };
  }

  async function exportBackup(): Promise<void> {
    if (backupBusy) return;
    tap();
    backupBusy = true;
    backupError = null;
    backupMessage = null;
    try {
      const data = buildBackupData();
      if (backupMode === 'plain') {
        const name = `babel-nest-backup-${stamp()}.json`;
        downloadTextFile(name, serializeBackup(data), 'application/json');
        generatedPassword = '';
        backupMessage = t('k227', { name });
      } else {
        const password = passwordMode === 'auto' ? generateBackupPassword() : customPassword;
        if (passwordMode === 'custom' && password.length < 6) {
          backupError = t('k12');
          return;
        }
        const envelope = await encryptBackupData(data, password);
        const name = `babel-nest-backup-encrypted-${stamp()}.json`;
        downloadTextFile(name, serializeBackup(envelope), 'application/json');
        generatedPassword = passwordMode === 'auto' ? password : '';
        backupMessage =
          passwordMode === 'auto'
            ? t('k248', { name })
            : t('k247', { name });
      }
    } catch {
      backupError = t('k131');
    } finally {
      backupBusy = false;
    }
  }

  async function copyGeneratedPassword(): Promise<void> {
    if (!generatedPassword) return;
    tap();
    try {
      await navigator.clipboard.writeText(generatedPassword);
      app.notify(t('k105'), 'ok');
    } catch {
      app.notify(t('k106'), 'error');
    }
  }

  async function onBackupFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    importError = null;
    importMessage = null;
    pendingBackup = null;
    importPassword = '';
    try {
      const text = await file.text();
      const value = parseBackupJson(text);
      pendingBackup = { fileName: file.name, value };
    } catch {
      importError = t('k132');
    }
  }

  function applyBackupData(data: NeonmarkBackup): { bookmarks: number; reading: number; skipped: number } {
    const now = Date.now();
    const bookmarkUrls = new Set(app.snapshot.bookmarks.map((item) => item.url));
    const readingUrls = new Set(app.snapshot.reading.map((item) => item.url));
    let bookmarks = 0;
    let reading = 0;
    let skipped = 0;
    for (const entry of data.bookmarks) {
      if (typeof entry.expiresAt === 'number' && entry.expiresAt <= now) {
        skipped += 1;
        continue;
      }
      if (bookmarkUrls.has(entry.url)) {
        skipped += 1;
        continue;
      }
      const result = app.addBookmark(entry.url, entry.title, entry.tags, {
        hidden: entry.hidden,
        expiresAt: entry.expiresAt ?? null,
      });
      if (result.ok) {
        bookmarkUrls.add(entry.url);
        bookmarks += 1;
      } else {
        skipped += 1;
      }
    }
    for (const entry of data.reading) {
      if (typeof entry.expiresAt === 'number' && entry.expiresAt <= now) {
        skipped += 1;
        continue;
      }
      if (readingUrls.has(entry.url)) {
        skipped += 1;
        continue;
      }
      const result = app.addReading(entry.url, entry.title, entry.tags, {
        hidden: entry.hidden,
        expiresAt: entry.expiresAt ?? null,
      });
      if (result.ok) {
        readingUrls.add(entry.url);
        reading += 1;
        if (entry.completedAt !== null && result.id) app.completeReading(result.id);
      } else {
        skipped += 1;
      }
    }
    return { bookmarks, reading, skipped };
  }

  async function runImportBackup(): Promise<void> {
    if (!pendingBackup || importBusy) return;
    tap();
    importBusy = true;
    importError = null;
    importMessage = null;
    try {
      let data: NeonmarkBackup;
      if (isEncryptedBackup(pendingBackup.value)) {
        if (!importPassword) {
          importError = t('k144');
          return;
        }
        try {
          data = await decryptBackupData(pendingBackup.value, importPassword);
        } catch {
          importError = t('k143');
          return;
        }
      } else {
        data = pendingBackup.value;
      }
      const counts = applyBackupData(data);
      importMessage = t('k151', { b: counts.bookmarks, r: counts.reading, s: counts.skipped });
      pendingBackup = null;
      importPassword = '';
      app.notify(t('k301'), 'ok');
    } finally {
      importBusy = false;
    }
  }

  async function onBrowserFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    importError = null;
    importMessage = null;
    try {
      const items = parseBrowserBookmarkHtml(await file.text());
      const existing = new Set(app.snapshot.bookmarks.map((item) => item.url));
      let added = 0;
      let skipped = 0;
      for (const item of items) {
        if (existing.has(item.url)) {
          skipped += 1;
          continue;
        }
        const result = app.addBookmark(item.url, item.title, item.tags);
        if (result.ok) {
          existing.add(item.url);
          added += 1;
        } else {
          skipped += 1;
        }
      }
      importMessage = t('k159', { added, skipped });
      app.notify(t('k156'), 'ok');
    } catch {
      importError = t('k152');
    }
  }

  function exportToBrowser(): void {
    tap();
    const name = `babel-nest-bookmarks-${stamp()}.html`;
    downloadTextFile(name, buildBrowserBookmarkHtml(buildBackupData()), 'text/html;charset=utf-8');
    importMessage = t('k30', { name });
    app.notify(t('k252'), 'ok');
  }

  async function savePassword(): Promise<void> {
    if (privacyBusy) return;
    privacyError = null;
    privacyMessage = null;
    if (newPassword.length < 4) {
      privacyError = t('k9');
      return;
    }
    if (newPassword !== confirmPassword) {
      privacyError = t('k274');
      return;
    }
    privacyBusy = true;
    try {
      const ok = await app.setPrivacyPassword(newPassword);
      if (!ok) {
        privacyError = t('k145');
        return;
      }
      newPassword = '';
      confirmPassword = '';
      passwordArm = false;
      privacyMessage = t('k320');
    } finally {
      privacyBusy = false;
    }
  }

  async function removePassword(): Promise<void> {
    if (!passwordArm) {
      tap();
      passwordArm = true;
      return;
    }
    privacyBusy = true;
    try {
      await app.setPrivacyPassword(null);
      passwordArm = false;
      privacyMessage = t('k147');
    } finally {
      privacyBusy = false;
    }
  }

  async function toggleBiometric(): Promise<void> {
    privacyError = null;
    privacyMessage = null;
    if (app.hasPrivacyBiometric) {
      if (!biometricArm) {
        tap();
        biometricArm = true;
        return;
      }
      app.disablePrivacyBiometric();
      biometricArm = false;
      privacyMessage = t('k138');
      return;
    }
    privacyBusy = true;
    try {
      const ok = await app.enablePrivacyBiometric();
      if (!ok) {
        privacyError = t('k139');
        return;
      }
      privacyMessage = t('k140');
    } finally {
      privacyBusy = false;
    }
  }

  function disarmReset(): void {
    if (resetTimer) clearTimeout(resetTimer);
    resetTimer = undefined;
    resetStep = 0;
  }

  function handleResetTap(event: MouseEvent): void {
    if (resetBusy) return;
    tap();
    const button = (event.currentTarget as HTMLElement).parentElement!;
    button.classList.remove('is-shaking');
    void button.offsetWidth;
    button.classList.add('is-shaking');
    if (resetTimer) clearTimeout(resetTimer);
    if (resetStep < 2) {
      resetStep += 1;
      resetTimer = setTimeout(() => {
        resetStep = 0;
        resetTimer = undefined;
      }, 2500);
      return;
    }
    resetTimer = undefined;
    resetStep = 0;
    resetBusy = true;
    void app.factoryReset();
  }

  function close(): void {
    tap();
    onclose();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (clientInfoOpen) {
        event.preventDefault();
        clientInfoOpen = false;
        clientCopied = false;
        return;
      }
      if (accentPickerOpen) return;
      event.preventDefault();
      close();
    }
  }

  async function copyClientVerification(): Promise<void> {
    try {
      await navigator.clipboard.writeText(`${CLIENT_PACKAGE}\n${CLIENT_CERT_SHA256}`);
      clientCopied = true;
      if (clientCopyTimer) clearTimeout(clientCopyTimer);
      clientCopyTimer = setTimeout(() => {
        clientCopied = false;
        clientCopyTimer = undefined;
      }, 2200);
    } catch {
      app.notify(t('k107'), 'error');
    }
  }

  onMount(() => {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeydown);
    panelEl?.focus();
    return () => {
      if (resetTimer) clearTimeout(resetTimer);
      if (clientCopyTimer) clearTimeout(clientCopyTimer);
      window.removeEventListener('keydown', onKeydown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  });
</script>

<div class="overlay">
  <div
    class="settings-dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="settings-title"
    tabindex="-1"
    bind:this={panelEl}
    data-testid="settings-overlay"
  >
    <header class="settings-head">
      <div class="head-text">
        <span class="eyebrow">{t('k292')}</span>
        <h2 id="settings-title">{t('k293')}</h2>
      </div>
      <button class="btn btn-sm settings-close" type="button" onclick={close} data-testid="settings-close">
        {t('k314')}
      </button>
    </header>

    <div class="settings-body">
      {#if app.canInstall}
        <div class="install-row">
          <button class="btn btn-sm btn-primary" type="button" onclick={() => void app.promptInstall()} data-testid="install-app">
            {t('k0')}
          </button>
          <span class="hint">{t('k165')}</span>
        </div>
      {/if}
      <!-- Appearance -->
      <section class="settings-section" aria-labelledby="settings-appearance">
        <h3 id="settings-appearance">{t('k221')}</h3>
        <div class="row">
          <span class="row-label">{t('k291')}</span>
          <div class="segmented" role="group" aria-label={t('k291')}>
            <button
              class={{ 'seg-btn': true, 'is-active': i18n.lang === 'ja' }}
              type="button"
              lang="ja"
              onclick={() => { tap(); app.setLanguage('ja'); }}
              aria-pressed={i18n.lang === 'ja'}
              data-testid="language-ja"
            >
              日本語
            </button>
            <button
              class={{ 'seg-btn': true, 'is-active': i18n.lang === 'en' }}
              type="button"
              lang="en"
              onclick={() => { tap(); app.setLanguage('en'); }}
              aria-pressed={i18n.lang === 'en'}
              data-testid="language-en"
            >
              English
            </button>
          </div>
        </div>
        <div class="row">
          <span class="row-label">{t('k125')}</span>
          <div class="segmented" role="group" aria-label={t('k125')}>
            {#each THEMES as item (item.id)}
              <button
                class={{ 'seg-btn': true, 'is-active': app.theme === item.id }}
                type="button"
                onclick={() => {
                  tap();
                  app.setTheme(item.id);
                }}
                aria-pressed={app.theme === item.id}
                data-testid={`theme-${item.id}`}
              >
                {t(item.label)}
              </button>
            {/each}
          </div>
        </div>
        <div class="row">
          <span class="row-label">{t('k79')}</span>
          <div class="accent-row">
            <div class="swatches">
              {#each ACCENTS as color (color)}
                <button
                  class={{ swatch: true, 'is-active': app.accent === color }}
                  type="button"
                  style={`--swatch:${color}`}
                  onclick={() => {
                    tap();
                    app.setAccent(color);
                  }}
                  aria-label={t('k80', { color })}
                  aria-pressed={app.accent === color}
                  data-testid="accent-preset"
                ></button>
              {/each}
            </div>
            <button
              class={{ 'accent-action': true, 'is-active': app.accentSource === 'system' }}
              type="button"
              onclick={() => {
                tap();
                if (!app.useSystemAccent()) app.notify(t('k277'), 'error');
              }}
              data-testid="accent-system"
            >
              <span class="system-dot" aria-hidden="true"></span>
              {t('k276')}
            </button>
            <button
              class="accent-action"
              type="button"
              onclick={() => {
                tap();
                app.clearToasts();
                accentPickerOpen = true;
              }}
              data-testid="accent-custom"
            >
              {t('k88')}
            </button>
            <span class="mono">{app.accent}</span>
          </div>
        </div>
      </section>

      <!-- Link behavior -->
      <section class="settings-section" aria-labelledby="settings-links">
        <h3 id="settings-links">{t('k171')}</h3>
        <div class="segmented wide" role="group" aria-label={t('k33')}>
          <button
            class={{ 'seg-btn': true, 'is-active': app.linkMode === 'external' }}
            type="button"
            onclick={() => {
              tap();
              app.setLinkMode('external');
            }}
            aria-pressed={app.linkMode === 'external'}
            data-testid="link-mode-external"
          >
            {t('k127')}
          </button>
          <button
            class={{ 'seg-btn': true, 'is-active': app.linkMode === 'in-app' }}
            type="button"
            onclick={() => {
              tap();
              app.setLinkMode('in-app');
            }}
            aria-pressed={app.linkMode === 'in-app'}
            data-testid="link-mode-in-app"
          >
            {t('k83')}
          </button>
        </div>
        {#if isAndroid}
          <p class="hint">
            {t('k19')}
          </p>
        {/if}
      </section>

      {#if isAndroid}
        <section class="settings-section" aria-labelledby="settings-client">
          <h3 id="settings-client">{t('k20')}</h3>
          <p class="hint">{t('k196')}</p>
          <div class="download-row">
            <a class="btn btn-sm btn-primary" href="/downloads/babel-nest-client.apk" download data-testid="download-client">{t('k17')}</a>
            <button class="btn btn-sm" type="button" onclick={() => { tap(); app.clearToasts(); clientCopied = false; clientInfoOpen = true; }} data-testid="client-verification-open">{t('k281')}</button>
          </div>
        </section>
      {/if}
      {#if !isMobile}
        <section class="settings-section" aria-labelledby="settings-extension">
          <h3 id="settings-extension">BABEL NEST Extension</h3>
          <p class="hint">{t('k27')}</p>
          <div class="download-row">
            <a class="btn btn-sm btn-primary" href="/downloads/babel-nest-extension.zip" download data-testid="download-extension">{t('k238')}</a>
            <a class="btn btn-sm" href="/downloads/babel-nest-extension-firefox.zip" download data-testid="download-extension-firefox">{t('k29')}</a>
          </div>
        </section>
      {/if}

      <!-- Privacy -->
      <section class="settings-section" aria-labelledby="settings-privacy">
        <h3 id="settings-privacy">{t('k160')}</h3>
        <p class="hint">
          {t('k324')}
        </p>
        {#if privacyError}<p class="form-error" role="alert" data-testid="privacy-error">{privacyError}</p>{/if}
        {#if privacyMessage}<p class="success-note" role="status" data-testid="privacy-message">{privacyMessage}</p>{/if}

        <div class="subblock">
          <div class="subhead">
            <strong>{t('k146')}</strong>
            <span class="state">{t(app.hasPrivacyPassword ? 'k338' : 'k255')}</span>
          </div>
          <form class="inline-form" onsubmit={(event) => { event.preventDefault(); void savePassword(); }}>
            <label class="field">
              <span class="field-label">{t('k241')}</span>
              <input
                class="input"
                type="password"
                autocomplete="new-password"
                bind:value={newPassword}
                data-testid="privacy-new-password"
              />
            </label>
            <label class="field">
              <span class="field-label">{t('k273')}</span>
              <input
                class="input"
                type="password"
                autocomplete="new-password"
                bind:value={confirmPassword}
                data-testid="privacy-confirm-password"
              />
            </label>
            <button class="btn btn-sm btn-primary" type="submit" disabled={privacyBusy} data-testid="privacy-set-password">
              [ {t(app.hasPrivacyPassword ? 'k339' : 'k340')} ]
            </button>
          </form>
          {#if app.hasPrivacyPassword}
            <button
              class={{ btn: true, 'btn-sm': true, 'btn-danger': true, 'is-armed': passwordArm }}
              type="button"
              onclick={() => void removePassword()}
              data-testid="privacy-remove-password"
            >
              {t(passwordArm ? 'k341' : 'k342')}
            </button>
          {/if}
        </div>

        <div class="subblock">
          <div class="subhead">
            <strong>{t('k135')}</strong>
            <span class="state">{t(app.hasPrivacyBiometric ? 'k343' : 'k344')}</span>
          </div>
          <p class="hint">{t('k224')}</p>
          <button
            class={{ btn: true, 'btn-sm': true, 'btn-danger': app.hasPrivacyBiometric && biometricArm, 'is-armed': app.hasPrivacyBiometric && biometricArm }}
            type="button"
            onclick={() => void toggleBiometric()}
            disabled={privacyBusy}
            data-testid="privacy-biometric-toggle"
          >
            {#if app.hasPrivacyBiometric}
              {t(biometricArm ? 'k345' : 'k346')}
            {:else}
              {t('k49')}
            {/if}
          </button>
        </div>

        <div class="subblock">
          <div class="subhead">
            <strong>{t('k118')}</strong>
            <span class="state">{t('k62', { n: app.allTags().length })}</span>
          </div>
          <p class="hint">{t('k323')}</p>
          {#if app.allTags().length > 0}
            <div class="tag-manage">
              {#each app.allTags() as tag (tag)}
                <button
                  class={{ 'tag-toggle': true, 'is-hidden': app.isTagHidden(tag) }}
                  type="button"
                  onclick={() => {
                    tap();
                    app.setTagHidden(tag, !app.isTagHidden(tag));
                  }}
                  aria-pressed={app.isTagHidden(tag)}
                  data-testid="tag-hide-toggle"
                  data-tag={tag}
                >
                  <span>#{tag}</span>
                  <small>{t(app.isTagHidden(tag) ? 'k316' : 'k331')}</small>
                </button>
              {/each}
            </div>
          {:else}
            <p class="hint">{t('k120')}</p>
          {/if}
        </div>
      </section>

      <!-- Backup & migration -->
      <section class="settings-section" aria-labelledby="settings-backup">
        <h3 id="settings-backup">{t('k129')}</h3>
        {#if backupError}<p class="form-error" role="alert" data-testid="backup-error">{backupError}</p>{/if}
        {#if backupMessage}<p class="success-note" role="status" data-testid="backup-message">{backupMessage}</p>{/if}

        <div class="subblock">
          <div class="subhead"><strong>{t('k24')}</strong></div>
          <div class="segmented" role="group" aria-label={t('k133')}>
            <button
              class={{ 'seg-btn': true, 'is-active': backupMode === 'plain' }}
              type="button"
              onclick={() => {
                tap();
                backupMode = 'plain';
                backupError = null;
                backupMessage = null;
              }}
              aria-pressed={backupMode === 'plain'}
              data-testid="backup-mode-plain"
            >
              {t('k226')}
            </button>
            <button
              class={{ 'seg-btn': true, 'is-active': backupMode === 'encrypted' }}
              type="button"
              onclick={() => {
                tap();
                backupMode = 'encrypted';
                backupError = null;
                backupMessage = null;
              }}
              aria-pressed={backupMode === 'encrypted'}
              data-testid="backup-mode-encrypted"
            >
              {t('k249')}
            </button>
          </div>
          {#if backupMode === 'encrypted'}
            <div class="segmented" role="group" aria-label={t('k148')}>
              <button
                class={{ 'seg-btn': true, 'is-active': passwordMode === 'auto' }}
                type="button"
                onclick={() => {
                  tap();
                  passwordMode = 'auto';
                  backupError = null;
                }}
                aria-pressed={passwordMode === 'auto'}
                data-testid="backup-password-auto"
              >
                {t('k287')}
              </button>
              <button
                class={{ 'seg-btn': true, 'is-active': passwordMode === 'custom' }}
                type="button"
                onclick={() => {
                  tap();
                  passwordMode = 'custom';
                  backupError = null;
                }}
                aria-pressed={passwordMode === 'custom'}
                data-testid="backup-password-custom"
              >
                {t('k186')}
              </button>
            </div>
            {#if passwordMode === 'custom'}
              <label class="field">
                <span class="field-label">{t('k134')}</span>
                <input
                  class="input"
                  type="password"
                  autocomplete="new-password"
                  bind:value={customPassword}
                  data-testid="backup-custom-password"
                />
              </label>
            {:else}
              <p class="hint">{t('k279')}</p>
            {/if}
          {/if}
          <div class="row-actions">
            <button
              class="btn btn-primary btn-sm"
              type="button"
              onclick={() => void exportBackup()}
              disabled={backupBusy}
              data-testid="backup-export"
            >
              {t('k48')}
            </button>
          </div>
          {#if generatedPassword}
            <div class="generated-password" data-testid="backup-generated-password">
              <span class="auto-label">{t('k18')}</span>
              <code>{generatedPassword}</code>
              <button class="btn btn-sm" type="button" onclick={() => void copyGeneratedPassword()} data-testid="backup-copy-password">
                [ COPY PASSWORD ]
              </button>
            </div>
          {/if}
        </div>

        <div class="subblock">
          <div class="subhead"><strong>{t('k25')}</strong></div>
          <input
            class="file-input"
            type="file"
            accept=".json,application/json"
            onchange={(event) => void onBackupFile(event)}
            data-testid="backup-import-file"
          />
          {#if pendingBackup}
            <p class="hint">
              {t('k309', { name: pendingBackup.fileName, kind: t(isEncryptedBackup(pendingBackup.value) ? 'k347' : 'k348') })}
              {#if !isEncryptedBackup(pendingBackup.value)}
                {t('k68', { b: pendingBackup.value.bookmarks.length, r: pendingBackup.value.reading.length })}
              {/if}
            </p>
            {#if isEncryptedBackup(pendingBackup.value)}
              <label class="field">
                <span class="field-label">{t('k130')}</span>
                <input
                  class="input"
                  type="password"
                  autocomplete="off"
                  bind:value={importPassword}
                  data-testid="backup-import-password"
                />
              </label>
            {/if}
            <button
              class="btn btn-primary btn-sm"
              type="button"
              onclick={() => void runImportBackup()}
              disabled={importBusy}
              data-testid="backup-import-run"
            >
              {t('k45')}
            </button>
          {/if}
          {#if importError}<p class="form-error" role="alert" data-testid="import-error">{importError}</p>{/if}
          {#if importMessage}<p class="success-note" role="status" data-testid="import-message">{importMessage}</p>{/if}
        </div>

        <div class="subblock">
          <div class="subhead"><strong>{t('k158')}</strong></div>
          <p class="hint">{t('k32')}</p>
          <input
            bind:this={browserInput}
            class="file-input"
            type="file"
            accept=".html,.htm,text/html"
            onchange={(event) => void onBrowserFile(event)}
            data-testid="browser-import-file"
          />
          <div class="row-actions">
            <button
              class="btn btn-sm"
              type="button"
              onclick={() => {
                tap();
                browserInput?.click();
              }}
              data-testid="browser-import-button"
            >
              {t('k50')}
            </button>
            <button
              class="btn btn-sm"
              type="button"
              onclick={exportToBrowser}
              data-testid="browser-export"
            >
              {t('k51')}
            </button>
          </div>
          <p class="hint">
            {t('k296')}
          </p>
        </div>
      </section>

      <details
        class="danger-details"
        data-testid="reset-details"
        ontoggle={(event) => {
          if (!(event.currentTarget as HTMLDetailsElement).open) disarmReset();
        }}
      >
        <summary>{t('k199')}</summary>
        <section class="danger-section" aria-label={t('k311')} data-armed={resetStep > 0} data-step={resetStep}>
          <span class="danger-label" data-testid="reset-state">
            {resetBusy ? '' : t(RESET_LABELS[resetStep])}
          </span>
          <span class="reset-wrap">
            <button
              class={{ 'hidden-reset': true, 'is-armed': resetStep > 0 }}
              type="button"
              onclick={handleResetTap}
              disabled={resetBusy}
              aria-label={t('k82')}
              data-testid="hidden-reset"
            >
              {resetBusy ? t('k201') : t('k199')}
            </button>
          </span>
        </section>
      </details>
    </div>
  </div>
</div>

  {#if accentPickerOpen}
    <ColorPicker
      initial={app.accent}
      onapply={(color) => {
        app.setAccent(color);
        accentPickerOpen = false;
      }}
      onclose={() => (accentPickerOpen = false)}
      onsystem={() => {
        accentPickerOpen = false;
        if (!app.useSystemAccent()) app.notify(t('k277'), 'error');
      }}
    />
  {/if}

  {#if clientInfoOpen}
    <div
      class="info-overlay"
      role="presentation"
      onclick={(event) => {
        if (event.target === event.currentTarget) {
          clientInfoOpen = false;
          clientCopied = false;
        }
      }}
    >
      <div class="info-dialog" role="dialog" aria-modal="true" aria-labelledby="client-info-title" data-testid="client-verification-dialog">
        <header class="info-head">
          <div>
            <span class="eyebrow">{t('k26')}</span>
            <h3 id="client-info-title">{t('k282')}</h3>
          </div>
          <button class="info-close" type="button" onclick={() => { tap(); clientInfoOpen = false; clientCopied = false; }} aria-label={t('k313')}>×</button>
        </header>
        <p class="hint">{t('k21')}</p>
        <div class="info-row">
          <span>{t('k149')}</span>
          <code data-testid="client-package">{CLIENT_PACKAGE}</code>
        </div>
        <div class="info-row">
          <span>{t('k283')}</span>
          <code data-testid="client-cert">{CLIENT_CERT_SHA256}</code>
        </div>
        <div class="info-actions">
          <button class="btn btn-sm btn-primary" type="button" onclick={() => void copyClientVerification()} data-testid="client-verification-copy">
            {clientCopied ? t('k104') : t('k263')}
          </button>
          <button class="btn btn-sm" type="button" onclick={() => { tap(); clientInfoOpen = false; clientCopied = false; }}>{t('k313')}</button>
        </div>
      </div>
    </div>
  {/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 85;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: var(--overlay);
    overflow-y: auto;
  }

  .settings-dialog {
    width: min(780px, 100%);
    max-height: calc(100dvh - 32px);
    overflow-y: auto;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--panel-solid);
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.45);
    outline: none;
  }

  .settings-head {
    position: sticky;
    top: 0;
    z-index: 3;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 16px 20px;
    border-bottom: 1px solid var(--line);
    background: var(--panel-solid);
  }

  .head-text {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .settings-head h2 {
    font-size: 18px;
    font-weight: 700;
    color: var(--text);
    margin: 0;
  }

  .settings-close {
    flex: none;
    white-space: nowrap;
  }

  .settings-body {
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding: 18px 20px 24px;
  }

  .install-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 10px;
  }

  .settings-section {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--line);
  }

  .settings-section:last-child {
    border-bottom: 0;
    padding-bottom: 0;
  }

  .settings-section h3 {
    margin: 0;
    color: var(--muted);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0;
  }

  .row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px 16px;
  }

  .row-label {
    min-width: 118px;
    color: var(--muted);
    font-size: 11px;
    font-weight: 700;
  }

  .segmented {
    display: inline-flex;
    flex-wrap: wrap;
    border: 1px solid var(--line-strong);
    background: var(--bg-deep);
  }

  .segmented.wide {
    width: 100%;
  }

  .seg-btn {
    min-height: 36px;
    padding: 6px 12px;
    color: var(--muted);
    font-family: inherit;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
    white-space: nowrap;
    flex: 1 1 auto;
  }

  .seg-btn + .seg-btn {
    border-left: 1px solid var(--line-strong);
  }

  .seg-btn.is-active {
    background: var(--accent);
    color: var(--accent-ink);
  }

  .accent-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .swatches {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .swatch {
    width: 28px;
    height: 28px;
    background: var(--swatch);
    border: 1px solid var(--line-strong);
  }

  .swatch.is-active {
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }


  .mono {
    color: var(--dim);
    font-size: 10px;
  }

  .hint {
    margin: 0;
    color: var(--muted);
    font-size: 11px;
    line-height: 1.7;
  }

  .success-note {
    margin: 0;
    padding: 8px 10px;
    border: 1px solid var(--accent-line);
    background: var(--accent-wash);
    color: var(--accent);
    font-size: 11px;
    line-height: 1.6;
  }

  .subblock {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    border: 1px solid var(--line);
    background: var(--bg-deep);
  }

  .tag-manage {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .tag-toggle {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 30px;
    padding: 3px 9px;
    border: 1px solid var(--line);
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--text);
    font-size: 11px;
  }

  .tag-toggle small {
    color: var(--muted);
    font-size: 9px;
  }

  .tag-toggle.is-hidden {
    border-style: dashed;
    color: var(--dim);
  }

  .tag-toggle.is-hidden span {
    text-decoration: line-through;
  }

  .subhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--text);
  }

  .state {
    color: var(--dim);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
  }

  .inline-form {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
    gap: 8px;
    align-items: end;
  }

  .inline-form > .btn {
    min-height: 44px;
  }

  .row-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .generated-password {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    padding: 10px;
    border: 1px solid var(--accent-line);
    background: var(--accent-wash);
  }

  .generated-password code {
    font-size: 16px;
    font-weight: 800;
    color: var(--accent);
    word-break: break-all;
    user-select: all;
  }

  .auto-label {
    color: var(--accent);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.1em;
  }

  .file-input {
    display: block;
    width: 100%;
    min-height: 44px;
    padding: 5px 8px;
    border: 1px dashed var(--line-strong);
    border-radius: 10px;
    background: var(--bg-deep);
    color: var(--muted);
    font-size: 11px;
  }

  .file-input::file-selector-button {
    min-height: 30px;
    margin-right: 10px;
    padding: 0 12px;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    background: var(--panel-solid);
    color: var(--text);
    font: inherit;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
  }

  .file-input::file-selector-button:hover {
    border-color: var(--accent-line);
    color: var(--accent);
  }


  .danger-details {
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }

  .danger-details > summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border: 1px solid rgba(245, 197, 66, 0.55);
    border-radius: var(--radius-sm);
    background: rgba(245, 197, 66, 0.08);
    color: #f5c542;
    font-size: 11px;
    font-weight: 700;
    cursor: pointer;
    list-style: none;
    user-select: none;
  }

  .danger-details > summary::-webkit-details-marker {
    display: none;
  }

  .danger-details > summary::before {
    content: '▸';
  }

  .danger-details[open] > summary::before {
    content: '▾';
  }

  .danger-section {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
    padding: 14px;
    border: 1px solid #f5c542;
    border-radius: var(--radius-md);
    background: rgba(245, 197, 66, 0.06);
    animation: warning-pulse 1.8s ease-in-out infinite;
  }

  .danger-label {
    color: #f5c542;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-align: center;
  }

  .hidden-reset {
    min-width: 150px;
    padding: 8px 18px;
    border: 1px solid #f5c542;
    border-radius: var(--radius-sm);
    background: rgba(245, 197, 66, 0.12);
    color: #f5c542;
    font-size: 12px;
    font-weight: 700;
    transition:
      background-color var(--dur) var(--ease),
      border-color var(--dur) var(--ease),
      color var(--dur) var(--ease);
  }

  .hidden-reset:hover,
  .hidden-reset:focus-visible {
    border-color: #ffd75e;
    background: rgba(245, 197, 66, 0.22);
    color: #ffd75e;
  }

  .hidden-reset.is-armed {
    color: #1a1505;
    border-color: #f5c542;
    background: #f5c542;
  }

  :global(.is-shaking) {
    animation: reset-shake 260ms ease-out;
  }

  @keyframes reset-shake {
    0%,
    100% {
      transform: translateX(0);
    }
    20% {
      transform: translateX(-5px);
    }
    40% {
      transform: translateX(5px);
    }
    60% {
      transform: translateX(-3px);
    }
    80% {
      transform: translateX(3px);
    }
  }

  @keyframes warning-pulse {
    0%,
    100% {
      box-shadow: 0 0 0 0 rgba(245, 197, 66, 0);
    }
    50% {
      box-shadow:
        0 0 0 4px rgba(245, 197, 66, 0.15),
        0 0 18px rgba(245, 197, 66, 0.28);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .danger-section,
    .danger-section::before,
    :global(.is-shaking) {
      animation: none;
    }
  }

  .btn.is-armed {
    border-color: var(--danger);
  }

  @media (max-width: 640px) {
    .settings-head {
      padding: 14px 16px;
    }

    .settings-body {
      padding: 14px 16px 20px;
    }

    .inline-form {
      grid-template-columns: minmax(0, 1fr);
    }

    .row-label {
      min-width: 0;
      width: 100%;
    }
  }

  .download-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .download-row .btn {
    min-height: 38px;
    text-decoration: none;
  }

  .settings-dialog {
    border-radius: 18px;
    box-shadow: 0 28px 90px rgba(0, 0, 0, 0.5);
  }

  .settings-head {
    padding: 16px 20px;
    background: color-mix(in srgb, var(--panel-solid) 92%, var(--bg-deep));
  }

  .settings-head h2 {
    font-size: 18px;
  }

  .settings-body {
    gap: 12px;
  }

  .settings-section {
    gap: 12px;
    padding: 14px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--bg-deep);
  }

  .settings-section h3 {
    color: var(--text);
    font-size: 13px;
    letter-spacing: 0.02em;
  }

  .segmented {
    gap: 2px;
    padding: 3px;
    border-color: var(--line);
    border-radius: 10px;
    background: var(--bg-deep);
  }

  .seg-btn {
    min-height: 38px;
    padding: 8px 12px;
    border-radius: 8px;
  }

  .seg-btn + .seg-btn {
    border-left: 0;
  }

  .seg-btn.is-active {
    background: var(--accent);
    color: var(--accent-ink);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  }

  .swatches {
    gap: 8px;
  }

  .swatch {
    width: 32px;
    height: 32px;
    border: 2px solid var(--panel-solid);
    border-radius: 50%;
    box-shadow: 0 0 0 1px var(--line-strong);
  }

  .swatch.is-active {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }


  .subblock {
    border-radius: 12px;
    background: var(--panel-solid);
  }

  .tag-toggle {
    min-height: 34px;
    padding: 4px 10px;
  }

  @media (max-width: 640px) {
    .overlay {
      padding: 0;
      align-items: stretch;
    }

    .settings-dialog {
      width: 100%;
      max-height: 100dvh;
      min-height: 100dvh;
      border: 0;
      border-radius: 0;
    }

    .settings-head {
      padding: 14px 16px;
    }

    .settings-body {
      gap: 10px;
      padding: 12px 12px 24px;
    }

    .settings-section {
      padding: 12px;
      border-radius: 12px;
    }

    .row {
      align-items: stretch;
      gap: 8px;
    }

    .row-label {
      width: 100%;
      min-width: 0;
      font-size: 10px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }

    .segmented {
      width: 100%;
    }

    .seg-btn {
      flex: 1 1 0;
      padding: 8px 6px;
    }

    .accent-row {
      gap: 8px;
    }

    .mono {
      width: 100%;
    }
  }

  .danger-details {
    padding-top: 12px;
  }

  .danger-details > summary {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 8px 14px;
    border: 2px solid #f5c542;
    border-radius: 10px;
    background: #111;
    color: #ffd43b;
    font-size: 12px;
    font-weight: 800;
    letter-spacing: 0.04em;
    box-shadow: 0 0 0 2px rgba(245, 197, 66, 0.16);
  }

  .danger-details > summary::before,
  .danger-details[open] > summary::before {
    content: '⚠';
  }

  .danger-section {
    margin-top: 10px;
    padding: 16px 14px;
    border: 2px solid #f5c542;
    border-radius: 12px;
    background:
      repeating-linear-gradient(135deg, rgba(245, 197, 66, 0.15) 0 10px, transparent 10px 20px),
      #111;
    box-shadow:
      0 0 0 1px #000,
      inset 0 0 24px rgba(245, 197, 66, 0.08);
    animation: warning-pulse 1.8s ease-in-out infinite;
  }

  .danger-section[data-armed='true'] {
    border-color: #ff5c52;
    background:
      repeating-linear-gradient(135deg, rgba(255, 92, 82, 0.18) 0 10px, transparent 10px 20px),
      #120909;
    animation: danger-pulse 1.2s ease-in-out infinite;
  }

  .danger-label {
    color: #ffd43b;
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-align: center;
    text-shadow: 0 1px 0 #000;
  }

  .danger-section[data-armed='true'] .danger-label {
    color: #ff8a80;
  }

  .hidden-reset {
    min-width: 170px;
    padding: 10px 20px;
    border: 2px solid #f5c542;
    border-radius: 10px;
    background: #f5c542;
    color: #15120a;
    font-size: 13px;
    font-weight: 900;
    letter-spacing: 0.06em;
    box-shadow: 0 3px 0 #8a6a10;
  }

  .hidden-reset:hover,
  .hidden-reset:focus-visible {
    border-color: #ffd43b;
    background: #ffd43b;
    color: #15120a;
  }

  .hidden-reset.is-armed {
    border-color: #ff8a80;
    background: #d93025;
    color: #ffffff;
    box-shadow:
      0 3px 0 #7a1510,
      0 0 16px rgba(217, 48, 37, 0.45);
  }

  @keyframes danger-pulse {
    0%,
    100% {
      box-shadow: 0 0 0 0 rgba(255, 92, 82, 0);
    }
    50% {
      box-shadow:
        0 0 0 4px rgba(255, 92, 82, 0.22),
        0 0 20px rgba(255, 92, 82, 0.35);
    }
  }

  .danger-section {
    position: relative;
    overflow: hidden;
    border-color: #f5c542;
    background: #111;
    animation:
      warning-pulse 1.8s ease-in-out infinite,
      danger-enter 0.32s ease-out both;
  }

  .danger-section::before {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 10px;
    background: repeating-linear-gradient(
      135deg,
      rgba(245, 197, 66, 0.18) 0 10px,
      transparent 10px 20px
    );
    background-size: 28.28px 28.28px;
    animation: hazard-slide 1.5s linear infinite;
    pointer-events: none;
  }

  .danger-section > * {
    position: relative;
    z-index: 1;
  }

  .danger-section[data-step='1'] {
    border-color: #ff5c52;
    background: #120909;
    animation:
      danger-pulse 1.2s ease-in-out infinite,
      danger-enter 0.24s ease-out both;
  }

  .danger-section[data-step='1']::before {
    background: repeating-linear-gradient(
      135deg,
      rgba(255, 92, 82, 0.22) 0 10px,
      transparent 10px 20px
    );
    background-size: 28.28px 28.28px;
    animation: hazard-slide 0.9s linear infinite reverse;
  }

  .danger-section[data-step='2'] {
    border-color: #a82820;
    background:
      radial-gradient(circle at 24% 18%, rgba(170, 20, 14, 0.36), transparent 48%),
      radial-gradient(circle at 80% 82%, rgba(88, 0, 0, 0.5), transparent 54%),
      #070202;
    box-shadow:
      0 0 0 1px #000,
      0 0 26px rgba(130, 15, 10, 0.32),
      inset 0 0 28px rgba(0, 0, 0, 0.78);
    animation:
      danger-deep-pulse 1.5s ease-in-out infinite,
      danger-enter 0.24s ease-out both;
  }

  .danger-section[data-step='2']::before {
    opacity: 1;
    background: repeating-linear-gradient(
      135deg,
      rgba(168, 40, 32, 0.34) 0 10px,
      transparent 10px 20px
    );
    background-size: 28.28px 28.28px;
    animation: hazard-slide 1.8s linear infinite;
  }

  .danger-section[data-step='1'] .danger-label {
    animation: label-change 0.25s ease-out both;
  }

  .danger-section[data-step='2'] .danger-label {
    color: #ff5a50;
    text-shadow:
      0 0 12px rgba(200, 20, 12, 0.55),
      0 1px 0 #000;
    animation: label-change 0.25s ease-out both;
  }

  .danger-section[data-step='2'] .hidden-reset {
    border-color: #c23a2e;
    background: #5a1410;
    color: #ffd8d4;
    box-shadow:
      0 3px 0 #2e0806,
      0 0 22px rgba(150, 20, 12, 0.45);
  }

  @keyframes hazard-slide {
    from {
      background-position: 0 0;
    }
    to {
      background-position: 28.28px 28.28px;
    }
  }

  @keyframes danger-enter {
    from {
      opacity: 0;
      transform: translateY(-6px) scale(0.985);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }

  @keyframes danger-deep-pulse {
    0%,
    100% {
      box-shadow:
        0 0 0 1px #000,
        0 0 22px rgba(130, 15, 10, 0.28),
        inset 0 0 26px rgba(0, 0, 0, 0.72);
    }
    50% {
      box-shadow:
        0 0 0 1px #000,
        0 0 38px rgba(190, 25, 18, 0.5),
        inset 0 0 36px rgba(0, 0, 0, 0.9);
    }
  }

  @keyframes label-change {
    from {
      opacity: 0;
      transform: translateY(3px);
      letter-spacing: 0.02em;
    }
    to {
      opacity: 1;
      transform: translateY(0);
      letter-spacing: 0.04em;
    }
  }


  .accent-action {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 34px;
    padding: 5px 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-pill);
    color: var(--muted);
    font-size: 10px;
    font-weight: 700;
  }

  .accent-action:hover,
  .accent-action.is-active {
    border-color: var(--accent-line);
    color: var(--accent);
    background: var(--accent-wash);
  }

  .system-dot {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: conic-gradient(#f87171, #fbbf24, #4ade80, #38bdf8, #a78bfa, #f87171);
  }

  .info-overlay {
    position: fixed;
    inset: 0;
    z-index: 125;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: var(--overlay);
  }

  .info-dialog {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(460px, 100%);
    padding: 18px;
    border: 1px solid var(--line);
    border-radius: 18px;
    background: var(--panel-solid);
    box-shadow: 0 28px 90px rgba(0, 0, 0, 0.55);
  }

  .info-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .info-head .eyebrow {
    color: var(--accent);
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.08em;
  }

  .info-head h3 {
    margin: 2px 0 0;
    color: var(--text);
    font-size: 18px;
  }

  .info-close {
    width: 34px;
    height: 34px;
    border: 1px solid var(--line);
    border-radius: 10px;
    color: var(--muted);
    font-size: 19px;
  }

  .info-row {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: 11px;
    background: var(--bg-deep);
  }

  .info-row span {
    color: var(--muted);
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  .info-row code {
    color: var(--text);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    line-height: 1.5;
    overflow-wrap: anywhere;
    user-select: all;
  }

  .info-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 2px;
  }

  @media (max-width: 640px) {
    .info-overlay {
      align-items: flex-end;
      padding: 0;
    }

    .info-dialog {
      width: 100%;
      border-radius: 20px 20px 0 0;
      border-bottom: 0;
      padding: 18px 16px calc(18px + env(safe-area-inset-bottom, 0px));
    }
  }

  @media (max-width: 360px) {
    .seg-btn {
      padding: 8px 4px;
      font-size: 10px;
      letter-spacing: 0;
    }

    .swatches {
      gap: 6px;
    }

    .swatch {
      width: 30px;
      height: 30px;
    }
  }

</style>
