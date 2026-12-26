import { encodeQR } from 'qr';

/**
 * Render a sync code as an inline SVG string using low error correction (7%)
 * so the module count stays small enough to scan from a phone screen.
 */
export function makeQrSvg(text: string): string {
  return encodeQR(text, 'svg', { ecc: 'low', border: 2, scale: 4 });
}

export function downloadQrPng(text: string, filename = 'babel-nest-qr.png'): void {
  const matrix = encodeQR(text, 'raw', { ecc: 'low', border: 4 });
  const scale = 10;
  const size = matrix.length * scale;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#000000';
  for (let y = 0; y < matrix.length; y += 1) {
    for (let x = 0; x < matrix.length; x += 1) {
      if (matrix[y][x]) ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, 'image/png');
}
