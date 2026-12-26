<script lang="ts">
  import { onMount } from 'svelte';
  import { decodeQR } from 'qr/decode.js';
  import { tap } from '../lib/tap';

  let {
    validate,
    onresult,
  }: {
    /** Return an error message to keep scanning, or null to accept the QR text. */
    validate: (text: string) => Promise<string | null> | string | null;
    onresult: (text: string) => void;
  } = $props();

  let videoEl: HTMLVideoElement | undefined = $state();
  let cameraError = $state<string | null>(null);
  let hint = $state('カメラを起動しています...');
  let starting = $state(true);

  let stream: MediaStream | null = null;
  let rafId = 0;
  let disposed = false;
  let runToken = 0;
  let lastScanAt = 0;
  let cooldownUntil = 0;
  let decoding = false;
  let finished = false;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  function stopCamera(): void {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
    }
    if (videoEl) {
      videoEl.srcObject = null;
    }
  }

  function cameraErrorMessage(error: unknown): string {
    const name = error instanceof DOMException ? error.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      return 'カメラが許可されていません。';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
      return 'カメラがありません。';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
      return 'カメラを開始できません。';
    }
    return 'カメラを起動できません。';
  }

  async function startCamera(): Promise<void> {
    stopCamera();
    const token = (runToken += 1);
    cameraError = null;
    hint = 'カメラを起動しています...';
    starting = true;
    lastScanAt = 0;
    cooldownUntil = 0;
    decoding = false;
    finished = false;

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      starting = false;
      cameraError =
        'カメラ非対応（HTTPS）。コードを貼り付けてください。';
      return;
    }

    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (disposed || token !== runToken) {
        for (const track of media.getTracks()) track.stop();
        return;
      }
      stream = media;
      if (videoEl) {
        videoEl.srcObject = media;
        try {
          await videoEl.play();
        } catch {
          // Autoplay attributes usually win; scanning simply waits for frames.
        }
      }
      if (disposed || token !== runToken) return;
      starting = false;
      hint = 'QRコードを枠内に写してください';
      rafId = requestAnimationFrame(tick);
    } catch (error) {
      if (disposed || token !== runToken) return;
      starting = false;
      cameraError = cameraErrorMessage(error);
    }
  }

  async function handleDecoded(text: string, token: number): Promise<void> {
    try {
      let problem: string | null;
      try {
        problem = await validate(text);
      } catch {
        problem = 'QRを確認できません。';
      }
      if (disposed || finished || token !== runToken) return;
      if (problem) {
        hint = problem;
        cooldownUntil = performance.now() + 2200;
        return;
      }
      finished = true;
      stopCamera();
      onresult(text.trim());
    } finally {
      if (token === runToken) decoding = false;
    }
  }

  function tick(now: number): void {
    if (disposed || finished) return;
    const video = videoEl;
    if (
      ctx &&
      video &&
      now - lastScanAt > 110 &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    ) {
      lastScanAt = now;
      const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
      const width = Math.max(1, Math.round(video.videoWidth * scale));
      const height = Math.max(1, Math.round(video.videoHeight * scale));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      ctx.drawImage(video, 0, 0, width, height);
      const image = ctx.getImageData(0, 0, width, height);
      let decoded: string | null = null;
      try {
        decoded = decodeQR(image);
      } catch {
        // decodeQR throws when no symbol is found in this frame.
        decoded = null;
      }
      if (decoded && !decoding && now >= cooldownUntil) {
        decoding = true;
        void handleDecoded(decoded, runToken);
      }
    }
    rafId = requestAnimationFrame(tick);
  }

  onMount(() => {
    void startCamera();
    return () => {
      disposed = true;
      runToken += 1;
      stopCamera();
    };
  });
</script>

<div class="scanner">
  <div class={{ 'scan-stage': true, 'has-error': Boolean(cameraError) }}>
    <video
      bind:this={videoEl}
      class={{ 'scan-video': true, 'is-hidden': Boolean(cameraError) }}
      playsinline
      muted
      autoplay
      aria-label="QRコード読み取りカメラ"
    ></video>
    {#if !cameraError}
      <div class="scan-frame" aria-hidden="true">
        <span class="corner tl"></span>
        <span class="corner tr"></span>
        <span class="corner bl"></span>
        <span class="corner br"></span>
        <span class="scan-axis"></span>
      </div>
      {#if starting}
        <div class="scan-boot" aria-hidden="true">CAMERA STARTING...</div>
      {/if}
    {/if}
  </div>

  {#if cameraError}
    <div class="scan-error" role="alert">
      <p>{cameraError}</p>
      <button
        class="btn btn-sm"
        type="button"
        onclick={() => {
          tap();
          void startCamera();
        }}
      >
        [ カメラを再試行 ]
      </button>
    </div>
  {:else}
    <p class="scan-hint" aria-live="polite">{hint}</p>
  {/if}
  <p class="scan-note">
    カメラ映像は端末内のQR認識のみに使用し、保存・送信しません。使えない場合は下のコード貼り付けを利用してください。
  </p>
</div>

<style>
  .scanner {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    width: 100%;
  }

  .scan-stage {
    position: relative;
    width: 100%;
    max-width: 360px;
    aspect-ratio: 4 / 3;
    overflow: hidden;
    border: 1px solid var(--line-strong);
    background: #030504;
  }

  .scan-stage.has-error {
    display: none;
  }

  .scan-video {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    background: #030504;
  }

  .scan-video.is-hidden {
    visibility: hidden;
  }

  .scan-frame {
    position: absolute;
    inset: 14%;
    border: 1px solid var(--accent-line);
    pointer-events: none;
  }

  .corner {
    position: absolute;
    width: 20px;
    height: 20px;
    border-color: var(--accent);
    border-style: solid;
    border-width: 0;
  }

  .tl {
    top: -1px;
    left: -1px;
    border-top-width: 2px;
    border-left-width: 2px;
  }

  .tr {
    top: -1px;
    right: -1px;
    border-top-width: 2px;
    border-right-width: 2px;
  }

  .bl {
    bottom: -1px;
    left: -1px;
    border-bottom-width: 2px;
    border-left-width: 2px;
  }

  .br {
    bottom: -1px;
    right: -1px;
    border-bottom-width: 2px;
    border-right-width: 2px;
  }

  .scan-axis {
    position: absolute;
    top: 50%;
    left: 8%;
    right: 8%;
    height: 1px;
    background: linear-gradient(90deg, transparent, var(--accent), transparent);
    opacity: 0.55;
  }

  .scan-boot {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--accent);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.16em;
    background: var(--overlay);
  }

  .scan-hint {
    min-height: 36px;
    max-width: 44ch;
    color: var(--text);
    font-size: 12px;
    line-height: 1.5;
    text-align: center;
  }

  .scan-error {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 14px;
    border: 1px solid var(--danger-line);
    background: var(--danger-wash);
    color: var(--danger);
    font-size: 12px;
    line-height: 1.6;
    text-align: center;
  }

  .scan-note {
    max-width: 52ch;
    color: var(--dim);
    font-size: 10px;
    line-height: 1.6;
    text-align: center;
  }
</style>
