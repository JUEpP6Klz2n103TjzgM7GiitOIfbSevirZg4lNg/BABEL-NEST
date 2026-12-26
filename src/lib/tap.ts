/** Fire a very short haptic tick on devices that support the Vibration API. */
export function tap(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(8);
    } catch {
      // Vibration can be blocked by permissions policy; ignore.
    }
  }
}
