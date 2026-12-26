<script lang="ts">
  import { onMount } from 'svelte';
  import { app } from '../lib/store.svelte';
  import { formatTime } from '../lib/format';
  import {
    InviteClaimError,
    normalizeOtp,
    parseInvite,
    type InviteBundle,
    type ParsedInvite,
  } from '../lib/invite';
  import { tap } from '../lib/tap';
  import QrCode from './QrCode.svelte';
  import Scanner from './Scanner.svelte';

  let {
    onclose,
    initialInvite = null,
  }: { onclose: () => void; initialInvite?: string | null } = $props();

  const TTL_KEY = 'neonmark.invite.ttl.v1';
  const MAX_ATTEMPTS = 5;

  let scanning = $state(false);
  let inviteInput = $state('');
  let parsedInvite = $state<ParsedInvite | null>(null);
  let guestStep = $state<'input' | 'otp'>('input');
  let otpInput = $state('');
  let guestError = $state<string | null>(null);
  let guestBusy = $state(false);

  let showInvite = $state(false);
  let invite = $state<InviteBundle | null>(null);
  let inviteError = $state<string | null>(null);
  let inviteNotice = $state<string | null>(null);
  let inviteBusy = $state(false);
  let ttlMinutes = $state(loadTtlMinutes());
  let now = $state(Date.now());
  let copied = $state(false);
  let confirmLeave = $state(false);
  let leaveTimer: ReturnType<typeof setTimeout> | undefined;
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  let tickTimer: ReturnType<typeof setInterval> | undefined;
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let pollBusy = false;
  let panelEl: HTMLDivElement | undefined = $state();
  let previousFocus: HTMLElement | null = null;

  const hasKey = $derived(Boolean(app.sync.keyCode));

  const statusInfo = $derived.by(() => {
    switch (app.sync.status) {
      case 'online':
        return {
          word: 'ONLINE',
          label: '同期可能（オンライン）',
          tone: 'live',
          desc: '開いている間はリアルタイム同期します。',
        };
      case 'offline':
        return {
          word: 'OFFLINE',
          label: 'オフライン / 後で自動同期',
          tone: 'busy',
          desc: app.sync.errorMessage ?? '変更はオンライン復帰時に自動同期します。',
        };
      case 'error':
        return {
          word: 'ERROR',
          label: '同期エラー',
          tone: 'error',
          desc: app.sync.errorMessage ?? '同期エラーが発生しました。',
        };
      default:
        return {
          word: 'UNPAIRED',
          label: '未設定',
          tone: 'idle',
          desc: 'グループ作成か招待リンクで参加してください。',
        };
    }
  });

  const remainingMs = $derived(invite?.expiresAt ? Math.max(0, invite.expiresAt - now) : 0);
  const remainingText = $derived(formatRemaining(remainingMs));

  function loadTtlMinutes(): number {
    try {
      const value = Number(localStorage.getItem(TTL_KEY));
      if (Number.isFinite(value) && value >= 1 && value <= 1440) return Math.floor(value);
    } catch {
      // ignore
    }
    return 10;
  }

  function saveTtlMinutes(): void {
    const clamped = Math.min(1440, Math.max(1, Math.floor(Number(ttlMinutes) || 10)));
    ttlMinutes = clamped;
    try {
      localStorage.setItem(TTL_KEY, String(clamped));
    } catch {
      // ignore
    }
  }

  function formatRemaining(ms: number): string {
    const total = Math.ceil(ms / 1000);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  async function createGroup(): Promise<void> {
    if (guestBusy) return;
    tap();
    guestError = null;
    guestBusy = true;
    try {
      await app.sync.createGroup();
      showInvite = false;
      invite = null;
      confirmLeave = false;
    } catch {
      guestError = 'グループを作成できませんでした。';
    } finally {
      guestBusy = false;
    }
  }

  function prepareInvite(text: string, viaScan = false): void {
    const parsed = parseInvite(text);
    if (!parsed) {
      guestError = viaScan
        ? 'BABEL NESTの招待QRではありません。'
        : '招待リンクが正しくありません。';
      return;
    }
    parsedInvite = parsed;
    inviteInput = text.trim();
    otpInput = '';
    guestError = null;
    scanning = false;
    guestStep = 'otp';
  }

  function validateScan(text: string): string | null {
    return parseInvite(text) ? null : 'BABEL NESTの招待QRではありません。';
  }

  function onScanned(text: string): void {
    // QR pairing deliberately stops at the number-confirmation step.
    prepareInvite(text, true);
  }

  async function claimOtp(): Promise<void> {
    if (guestBusy || !parsedInvite || !app.ready) return;
    guestError = null;
    const otp = normalizeOtp(otpInput);
    if (!otp) {
      guestError = 'ホストに表示された6桁の番号を入力してください。';
      return;
    }
    guestBusy = true;
    const current = parsedInvite;
    try {
      await app.sync.joinWithInvite(current, otp);
      guestStep = 'input';
      parsedInvite = null;
      inviteInput = '';
      otpInput = '';
      scanning = false;
    } catch (error) {
      if (error instanceof InviteClaimError) {
        switch (error.code) {
          case 'invalid_code':
            guestError =
              typeof error.attemptsRemaining === 'number'
                ? `番号が違います。残り ${error.attemptsRemaining} 回試せます。`
                : '番号が違います。';
            otpInput = '';
            break;
          case 'invite_locked':
            guestError = '上限です。新しいURLを発行してください。';
            guestStep = 'input';
            break;
          case 'invite_expired':
            guestError = '期限切れです。新しいURLを発行してください。';
            guestStep = 'input';
            break;
          case 'invite_invalid':
            guestError = '招待が無効です。';
            guestStep = 'input';
            break;
          case 'network':
            guestError = '同期サーバーに接続できません。';
            break;
          case 'decrypt':
            guestError = '招待の検証に失敗しました。';
            guestStep = 'input';
            break;
          default:
            guestError = '番号が正しくありません。';
        }
      } else {
        guestError = '番号を確認できませんでした。';
      }
    } finally {
      guestBusy = false;
    }
  }

  async function issueInvite(reason?: 'expired' | 'used' | 'manual'): Promise<void> {
    if (inviteBusy || !app.sync.keyCode) return;
    inviteBusy = true;
    inviteError = null;
    tap();
    saveTtlMinutes();
    try {
      const bundle = await app.sync.createInvite(ttlMinutes * 60);
      invite = bundle;
      now = Date.now();
      copied = false;
      inviteNotice =
        reason === 'expired'
          ? '有効期限が切れたため、再発行しました。'
          : reason === 'used'
            ? '使用されたため、再発行しました。'
            : reason === 'manual'
              ? '再発行しました。'
              : null;
    } catch {
      inviteError = '招待を発行できませんでした。';
    } finally {
      inviteBusy = false;
    }
  }

  async function pollInvite(): Promise<void> {
    const current = invite;
    if (!current || pollBusy || inviteBusy || !app.sync.keyCode) return;
    pollBusy = true;
    try {
      const status = await app.sync.inviteStatus(current.inviteId);
      if (invite?.inviteId !== current.inviteId) return;
      if (!status.active) {
        await issueInvite(status.reason === 'expired' ? 'expired' : 'used');
      }
    } catch {
      // Network errors are handled by the sync status; retry on next poll.
    } finally {
      pollBusy = false;
    }
  }

  async function toggleInvite(): Promise<void> {
    tap();
    if (showInvite) {
      showInvite = false;
      inviteNotice = null;
      inviteError = null;
      return;
    }
    showInvite = true;
    if (!invite) await issueInvite();
  }

  async function copyInviteLink(): Promise<void> {
    const url = invite?.url;
    if (!url) return;
    tap();
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const helper = document.createElement('textarea');
        helper.value = url;
        helper.setAttribute('readonly', '');
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        ok = document.execCommand('copy');
        helper.remove();
      } catch {
        ok = false;
      }
    }
    if (ok) {
      copied = true;
      if (copiedTimer) clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        copied = false;
        copiedTimer = undefined;
      }, 1800);
    } else {
      app.notify('長押しでリンクを選択してください。', 'error');
    }
  }

  function armDisconnect(): void {
    tap();
    if (confirmLeave) {
      if (leaveTimer) clearTimeout(leaveTimer);
      leaveTimer = undefined;
      confirmLeave = false;
      app.sync.disconnect();
      invite = null;
      showInvite = false;
      inviteNotice = null;
      inviteError = null;
      scanning = false;
      guestStep = 'input';
      parsedInvite = null;
      inviteInput = '';
      otpInput = '';
      guestError = null;
      return;
    }
    confirmLeave = true;
    if (leaveTimer) clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => {
      confirmLeave = false;
      leaveTimer = undefined;
    }, 3000);
  }

  function cancelDisconnect(): void {
    tap();
    if (leaveTimer) clearTimeout(leaveTimer);
    leaveTimer = undefined;
    confirmLeave = false;
  }

  function close(): void {
    tap();
    onclose();
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  onMount(() => {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeydown);
    if (initialInvite) prepareInvite(initialInvite);
    tickTimer = setInterval(() => {
      now = Date.now();
      if (invite && invite.expiresAt && now >= invite.expiresAt) void issueInvite('expired');
    }, 1000);
    pollTimer = setInterval(() => {
      void pollInvite();
    }, 4000);
    panelEl?.focus();
    return () => {
      window.removeEventListener('keydown', onKeydown);
      document.body.style.overflow = previousOverflow;
      if (copiedTimer) clearTimeout(copiedTimer);
      if (leaveTimer) clearTimeout(leaveTimer);
      if (tickTimer) clearInterval(tickTimer);
      if (pollTimer) clearInterval(pollTimer);
      previousFocus?.focus?.();
    };
  });

</script>

<div class="overlay">
  <div
    class="sync-dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="sync-dialog-title"
    tabindex="-1"
    bind:this={panelEl}
    data-testid="sync-overlay"
  >
    <header class="sync-head">
      <div class="sync-head-text">
        <span class="eyebrow">SYNC // ENCRYPTED</span>
        <h2 id="sync-dialog-title">同期セットアップ</h2>
      </div>
      <button
        class="btn btn-sm close-btn"
        type="button"
        onclick={close}
        aria-label="同期パネルを閉じる"
        data-testid="sync-close"
      >
        閉じる ×
      </button>
    </header>

    <div class="sync-body">
      {#if !hasKey}
        {#if scanning}
          <section class="stage" aria-label="招待QRを読み取る">
            <span class="stage-badge">SCAN // ONE-TIME INVITE</span>
            <h3 class="stage-title">招待QRを読み取る</h3>
            <p class="stage-desc">
              ホスト画面の招待QRを写し、6桁の番号を確認して入力します。
            </p>
            <Scanner validate={validateScan} onresult={onScanned} />
            {#if guestError}
              <p class="form-error" role="alert" data-testid="sync-setup-error">{guestError}</p>
            {/if}
            <button class="btn btn-sm btn-ghost" type="button" onclick={() => (scanning = false)}>
              [ 戻る ]
            </button>
          </section>
        {:else if guestStep === 'otp' && parsedInvite}
          <section class="stage" aria-label="ワンタイムパスワードを確認">
            <span class="stage-badge">VERIFY // ONE-TIME NUMBER</span>
            <h3 class="stage-title">6桁の番号を確認して参加</h3>
            <p class="stage-desc">
              <strong>6桁の番号</strong>を入力してください。
            </p>
            <label class="field">
              <span class="field-label"><span class="idx">[OTP]</span> ワンタイムパスワード</span>
              <input
                class="input otp-input"
                type="text"
                inputmode="numeric"
                autocomplete="one-time-code"
                autocapitalize="off"
                spellcheck="false"
                maxlength="7"
                placeholder="000 000"
                bind:value={otpInput}
                oninput={() => {
                  if (guestError) guestError = null;
                }}
                onkeydown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void claimOtp();
                  }
                }}
                data-testid="sync-otp-input"
              />
            </label>
            {#if guestError}
              <p class="form-error" role="alert" data-testid="sync-setup-error">{guestError}</p>
            {/if}
            <div class="actions-row">
              <button
                class="btn btn-primary"
                type="button"
                onclick={() => void claimOtp()}
                disabled={guestBusy || !app.ready}
                data-testid="sync-otp-submit"
              >
                [ 番号を確認して参加 ]
              </button>
              <button
                class="btn"
                type="button"
                onclick={() => {
                  tap();
                  guestStep = 'input';
                  parsedInvite = null;
                  otpInput = '';
                  guestError = null;
                  inviteInput = '';
                }}
                disabled={guestBusy}
                data-testid="sync-otp-back"
              >
                [ 戻る ]
              </button>
            </div>
            <p class="verify-note">
              5回間違えると招待は無効になります。
            </p>
          </section>
        {:else}
          <section class="stage" aria-label="同期をセットアップ">
            <span class="stage-badge">SYNC // SETUP</span>
            <h3 class="stage-title">暗号化された同期をはじめる</h3>
            <p class="stage-desc">
              次回から自動同期します。端末追加には<strong>招待リンクと6桁の番号</strong>が必要です。
            </p>

            <div class="choice-grid">
              <button
                class="choice-card"
                type="button"
                onclick={createGroup}
                disabled={guestBusy || !app.ready}
                data-testid="sync-create"
              >
                <span class="choice-step">NEW GROUP</span>
                <strong class="choice-title">新規同期グループを作成</strong>
                <span class="choice-desc">この端末を最初の端末として登録します。他の端末は、作成後に発行するワンタイム招待で追加します。</span>
                <span class="choice-arrow">[ 作成 → ]</span>
              </button>
            </div>

            <details class="manual-box" open>
              <summary>ワンタイム招待リンクで参加</summary>
              <div class="manual-body">
                <label class="field">
                  <span class="field-label"><span class="idx">[INVITE]</span> 招待リンク</span>
                  <textarea
                    class="input code-area"
                    placeholder="https://.../#invite=... を貼り付け"
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    bind:value={inviteInput}
                    oninput={() => (guestError = null)}
                    data-testid="sync-join-input"
                  ></textarea>
                </label>
                {#if guestError}
                  <p class="form-error" role="alert" data-testid="sync-setup-error">{guestError}</p>
                {/if}
                <div class="actions-row">
                  <button
                    class="btn btn-primary"
                    type="button"
                    onclick={() => prepareInvite(inviteInput)}
                    disabled={guestBusy || !app.ready}
                    data-testid="sync-join-submit"
                  >
                    [ 招待を確認する ]
                  </button>
                  <button
                    class="btn"
                    type="button"
                    onclick={() => {
                      tap();
                      guestError = null;
                      scanning = true;
                    }}
                    disabled={guestBusy || !app.ready}
                    data-testid="sync-scan"
                  >
                    [ QRを読み取る ]
                  </button>
                </div>
              </div>
            </details>
          </section>
        {/if}
      {:else}
        <section class="stage" aria-label="同期状態">
          <span class="stage-badge">SYNC // ACTIVE</span>
          <h3 class="stage-title">この端末は同期設定済みです</h3>
          <div class="sync-status-card">
            <div class="sync-status-head">
              <i class="status-dot {statusInfo.tone}" aria-hidden="true"></i>
              <span class="sync-status-word">{statusInfo.word}</span>
            </div>
            <strong data-testid="sync-status" data-status={app.sync.status}>
              {statusInfo.label}
            </strong>
            <p>{statusInfo.desc}</p>
            <dl class="link-facts">
              <div><dt>GROUP</dt><dd>{app.sync.groupLabel ?? '—'}</dd></div>
              <div><dt>TRANSPORT</dt><dd>Cloudflare HTTPS · E2EE (AES-GCM)</dd></div>
              <div><dt>PAIRING</dt><dd>One-time invite + OTP</dd></div>
              <div><dt>PENDING</dt><dd>{app.sync.pendingCount} updates</dd></div>
              <div>
                <dt>LAST SYNC</dt>
                <dd>{app.sync.lastSyncAt ? formatTime(app.sync.lastSyncAt) : '—'}</dd>
              </div>
            </dl>
          </div>

          <div class="actions-row">
            <button
              class="btn"
              type="button"
              onclick={() => void toggleInvite()}
              data-testid="sync-invite-toggle"
            >
              {showInvite ? '[ 招待を閉じる ]' : '[ 端末を追加（OTP招待） ]'}
            </button>
          </div>

          {#if showInvite}
            <div class="invite-box">
              <div class="invite-controls">
                <label class="field ttl-field">
                  <span class="field-label"><span class="idx">[TTL]</span> 招待の有効期限（分）</span>
                  <input
                    class="input"
                    type="number"
                    min="1"
                    max="1440"
                    step="1"
                    bind:value={ttlMinutes}
                    onchange={saveTtlMinutes}
                    data-testid="sync-invite-ttl"
                  />
                </label>
                <button
                  class="btn btn-sm"
                  type="button"
                  onclick={() => void issueInvite('manual')}
                  disabled={inviteBusy}
                  data-testid="sync-invite-refresh"
                >
                  [ 新しいURLを発行 ]
                </button>
              </div>

              {#if inviteError}
                <p class="form-error" role="alert" data-testid="sync-invite-error">{inviteError}</p>
              {/if}

              {#if inviteNotice}
                <p class="invite-notice" role="status" data-testid="sync-invite-notice">{inviteNotice}</p>
              {/if}

              {#if invite}
                <div class="invite-otp-card">
                  <span class="invite-label">ONE-TIME PASSWORD // 6 DIGITS</span>
                  <strong class="invite-otp" data-testid="sync-invite-otp">{invite.otpDisplay}</strong>
                  <span class="invite-countdown" data-testid="sync-invite-remaining">
                    残り {remainingText} / 1回限り
                  </span>
                </div>

                <QrCode
                  text={invite.url}
                  caption="INVITE QR // ONE-TIME"
                  testid="sync-invite-qr"
                />
                <div class="code-block">
                  <div class="code-head">
                    <span>ONE-TIME INVITE LINK</span>
                    <button
                      class="copy-btn"
                      type="button"
                      onclick={copyInviteLink}
                      data-testid="sync-invite-copy"
                    >
                      {copied ? '[ COPIED ]' : '[ COPY ]'}
                    </button>
                  </div>
                  <textarea
                    class="input code-area"
                    readonly
                    aria-label="ワンタイム招待リンク"
                    value={invite.url}
                    onfocus={(event) => event.currentTarget.select()}
                    data-testid="sync-invite-link"
                  ></textarea>
                </div>
                <p class="verify-note">
                  自動更新されます。
                </p>
              {:else if inviteBusy}
                <p class="invite-notice">発行中...</p>
              {/if}
            </div>
          {/if}

          <div class="danger-zone">
            <button
              class={{ btn: true, 'btn-sm': true, 'btn-danger': true, 'is-armed': confirmLeave }}
              type="button"
              onclick={armDisconnect}
              data-testid="sync-disconnect"
              data-armed={confirmLeave ? 'true' : 'false'}
            >
              {confirmLeave ? '[ もう一度押して解除 ]' : '[ 同期を解除 ]'}
            </button>
            {#if confirmLeave}
              <p class="form-error" role="alert">
                3秒以内にもう一度押すと解除します。ローカルデータは残り、再参加には新しい招待が必要です。
              </p>
              <button
                class="btn btn-sm"
                type="button"
                onclick={cancelDisconnect}
                data-testid="sync-cancel-disconnect"
              >
                [ キャンセル ]
              </button>
            {/if}
          </div>
        </section>
      {/if}
    </div>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: var(--overlay);
    overflow-y: auto;
  }

  .sync-dialog {
    width: min(640px, 100%);
    max-height: calc(100dvh - 32px);
    overflow-y: auto;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--panel-solid);
    box-shadow: 0 24px 80px rgba(0, 0, 0, 0.45);
    outline: none;
  }

  .sync-head {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 16px 24px;
    border-bottom: 1px solid var(--line);
    background: var(--panel-solid);
  }

  .sync-head-text {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .sync-head h2 {
    color: var(--text);
    font-size: 20px;
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.25;
    margin: 0;
  }

  .close-btn {
    flex: none;
    white-space: nowrap;
  }

  .sync-body {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 24px;
  }

  .stage {
    display: flex;
    flex-direction: column;
    gap: 16px;
    align-items: stretch;
  }

  .stage-badge {
    align-self: flex-start;
    padding: 4px 8px;
    border: 1px solid var(--accent-line);
    color: var(--accent);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.14em;
  }

  .stage-title {
    margin: 0;
    color: var(--text);
    font-size: 18px;
    font-weight: 800;
    line-height: 1.4;
  }

  .stage-desc {
    margin: 0;
    color: var(--muted);
    font-size: 12px;
    line-height: 1.8;
  }

  .choice-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }

  .choice-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    padding: 16px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-md);
    background: var(--panel);
    color: var(--text);
    text-align: left;
    font-family: inherit;
  }

  .choice-card:hover:not(:disabled) {
    border-color: var(--line-strong);
    background: var(--panel-raised);
  }

  .choice-step {
    color: var(--accent);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.14em;
  }

  .choice-title {
    font-size: 14px;
    font-weight: 800;
  }

  .choice-desc {
    color: var(--muted);
    font-size: 11px;
    line-height: 1.7;
  }

  .choice-arrow {
    color: var(--accent);
    font-size: 11px;
    font-weight: 700;
  }

  .manual-box {
    border: 1px solid var(--line);
    background: var(--bg-deep);
  }

  .manual-box summary {
    cursor: pointer;
    padding: 12px 14px;
    color: var(--text);
    font-size: 12px;
    font-weight: 700;
  }

  .manual-body {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 0 14px 14px;
  }

  .actions-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .sync-status-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    border: 1px solid var(--line-strong);
    background: var(--bg-deep);
  }

  .sync-status-head {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .sync-status-word {
    color: var(--muted);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.12em;
  }

  .sync-status-card > strong {
    color: var(--text);
    font-size: 14px;
  }

  .sync-status-card > p {
    margin: 0;
    color: var(--muted);
    font-size: 11px;
    line-height: 1.7;
  }

  .status-dot {
    display: inline-block;
    width: 7px;
    height: 7px;
    background: var(--dim);
  }

  .status-dot.live {
    background: #34c759;
    box-shadow: 0 0 8px rgba(52, 199, 89, 0.65);
  }

  .status-dot.busy {
    background: #ef4444;
    box-shadow: 0 0 8px rgba(239, 68, 68, 0.6);
  }

  .status-dot.error {
    background: var(--danger);
    box-shadow: 0 0 8px color-mix(in srgb, var(--danger) 55%, transparent);
  }

  .link-facts {
    display: grid;
    gap: 1px;
    margin: 0;
    border: 1px solid var(--line);
    background: var(--line);
  }

  .link-facts > div {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    padding: 7px 10px;
    background: var(--panel);
    font-size: 10px;
  }

  .link-facts dt {
    color: var(--dim);
    letter-spacing: 0.1em;
  }

  .link-facts dd {
    margin: 0;
    color: var(--text);
    text-align: right;
    word-break: break-word;
  }

  .otp-input {
    font-size: 24px;
    letter-spacing: 0.3em;
    text-align: center;
    min-height: 56px;
  }

  .invite-box {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px;
    border: 1px solid var(--accent-line);
    background: color-mix(in srgb, var(--accent) 3.5%, transparent);
  }

  .invite-controls {
    display: flex;
    align-items: end;
    gap: 10px;
    flex-wrap: wrap;
  }

  .invite-controls .btn {
    min-height: 44px;
  }

  .ttl-field {
    flex: 1;
    min-width: 150px;
  }

  .invite-otp-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    background: var(--bg-deep);
  }

  .invite-label {
    color: var(--dim);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.12em;
  }

  .invite-otp {
    color: var(--accent);
    font-size: 34px;
    font-weight: 800;
    letter-spacing: 0.18em;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
  }

  .invite-countdown {
    color: var(--muted);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.08em;
  }

  .invite-notice {
    margin: 0;
    color: var(--accent);
    font-size: 11px;
    line-height: 1.6;
  }

  .code-block {
    display: flex;
    flex-direction: column;
    gap: 6px;
    border: 1px solid var(--line-strong);
    background: var(--bg-deep);
  }

  .code-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--line);
    color: var(--muted);
    font-size: 9px;
    font-weight: 700;
    letter-spacing: 0.12em;
  }

  .copy-btn {
    padding: 4px 8px;
    border: 1px solid var(--line-strong);
    background: var(--panel);
    color: var(--accent);
    font-family: inherit;
    font-size: 9px;
    font-weight: 700;
  }

  .code-area {
    min-height: 74px;
    border: 0;
    resize: vertical;
    word-break: break-all;
  }

  .verify-note {
    margin: 0;
    color: var(--muted);
    font-size: 10px;
    line-height: 1.7;
  }

  .danger-zone {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }

  .btn.is-armed {
    animation: none;
    border-color: var(--danger);
  }

  @media (max-width: 480px) {
    .sync-head {
      padding: 14px 16px;
      gap: 10px;
    }

    .sync-head h2 {
      font-size: 18px;
    }

    .sync-body {
      padding: 16px;
    }

    .stage {
      gap: 14px;
    }

    .stage-title {
      font-size: 17px;
    }
  }
</style>
