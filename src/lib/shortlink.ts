import { isShortenerEnabled, resolveInstanceId } from '../../shortener.config.js';

let instanceId = '';

function instance(): string {
  return (instanceId ||= resolveInstanceId(location.hostname));
}

async function createShortLink(targetUrl: string): Promise<string | null> {
  let parsed: URL;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(parsed.protocol)) return null;
  const id = instance();
  const prefix = `/${id}/s/`;
  try {
    const response = await fetch(`/${id}/s`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: parsed.href }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    const short = data && typeof data === 'object' ? (data as { short?: unknown }).short : null;
    if (typeof short !== 'string' || !short.startsWith(prefix) || !/^[a-hjkm-np-z2-9]{11}$/.test(short.slice(prefix.length))) {
      return null;
    }
    return new URL(short, location.origin).href;
  } catch {
    return null;
  }
}

export async function resolveShareUrl(targetUrl: string): Promise<string> {
  const url = (isShortenerEnabled(location.hostname) ? await createShortLink(targetUrl) : null) ?? targetUrl;
  return /^https?:\/\//i.test(url) ? url : targetUrl;
}

export async function copyUrl(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

export async function nativeShare(url: string): Promise<'shared' | 'copied' | 'failed'> {
  if (navigator.share) {
    try {
      await navigator.share({ url });
      return 'shared';
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') return 'shared';
    }
  }
  return (await copyUrl(url)) ? 'copied' : 'failed';
}
