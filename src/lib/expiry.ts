export const EXPIRY_OPTIONS: Array<{ minutes: number; label: string }> = [
  { minutes: 0, label: 'なし' },
  { minutes: 1, label: '1分' },
  { minutes: 5, label: '5分' },
  { minutes: 30, label: '30分' },
  { minutes: 60, label: '1時間' },
  { minutes: 360, label: '6時間' },
  { minutes: 1440, label: '24時間' },
  { minutes: 10080, label: '7日' },
  { minutes: 43200, label: '30日' },
];

export function expiresAtFromMinutes(minutes: number, now = Date.now()): number | null {
  const value = Number(minutes);
  if (!Number.isFinite(value) || value <= 0) return null;
  return now + Math.round(value * 60_000);
}

export function formatExpiresAt(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return sameYear ? `${month}/${day} ${hour}:${minute}` : `${date.getFullYear()}/${month}/${day} ${hour}:${minute}`;
}
