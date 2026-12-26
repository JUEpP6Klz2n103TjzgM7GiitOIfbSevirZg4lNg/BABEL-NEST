const dateFormatter = new Intl.DateTimeFormat('ja-JP', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const timeFormatter = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function formatDate(timestamp: number): string {
  return dateFormatter.format(new Date(timestamp)).replace(/\//g, '.');
}

export function formatTime(timestamp: number): string {
  return timeFormatter.format(new Date(timestamp));
}


/** Only ever expose http(s) hrefs, even though Rust already canonicalises URLs. */
export function safeHref(url: string): string {
  return /^https?:\/\//i.test(url) ? url : '#';
}

export function displayUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return `${parsed.host}${path === '/' ? '' : path}`;
  } catch {
    return url;
  }
}

export function parseTagInput(value: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const part of value.normalize('NFKC').split(/[,\u3001]/)) {
    const tag = part.trim().replace(/^#+/, '').toLowerCase();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= 8) break;
  }
  return tags;
}
