import { t } from './i18n.svelte';

const MESSAGES: Record<string, string> = {
  EMPTY_URL: 'k40',
  INVALID_URL: 'k60',
  INVALID_TAGS: 'k117',
  INVALID_OP: 'k239',
  DUPLICATE_OP: 'k205',
  NOT_FOUND: 'k225',
  ALREADY_COMPLETED: 'k72',
  NOT_COMPLETED: 'k73',
};

/**
 * The Rust/Wasm core rejects with `JsValue::from_str(code)`, which wasm-bindgen
 * surfaces as a thrown string. Normalise any thrown value to a Japanese message.
 */
export function coreErrorMessage(error: unknown): string {
  let code = '';
  if (typeof error === 'string') {
    code = error;
  } else if (error instanceof Error) {
    code = error.message;
  } else if (error && typeof error === 'object' && 'message' in error) {
    code = String((error as { message?: unknown }).message ?? '');
  }
  return t(MESSAGES[code] ?? 'k222');
}
