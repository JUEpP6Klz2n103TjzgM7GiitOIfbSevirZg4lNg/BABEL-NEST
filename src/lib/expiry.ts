export const EXPIRY_OPTIONS: Array<{ minutes: number; label: string }> = [
  { minutes: 0, label: 'k78' },
  { minutes: 1, label: 'k3' },
  { minutes: 5, label: 'k10' },
  { minutes: 30, label: 'k6' },
  { minutes: 60, label: 'k4' },
  { minutes: 360, label: 'k13' },
  { minutes: 1440, label: 'k5' },
  { minutes: 10080, label: 'k16' },
  { minutes: 43200, label: 'k7' },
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
