const MESSAGES: Record<string, string> = {
  EMPTY_URL: 'URLを入力してください。',
  INVALID_URL: 'http:// または https:// の有効なURLを入力してください。',
  INVALID_TAGS: 'タグの形式が正しくありません。',
  INVALID_OP: '操作を処理できませんでした。',
  DUPLICATE_OP: '同じ操作がすでに処理されています。',
  NOT_FOUND: '対象が見つかりません。',
  ALREADY_COMPLETED: 'このアイテムはすでに読了済みです。',
  NOT_COMPLETED: 'このアイテムはまだ未読です。',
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
  return MESSAGES[code] ?? '失敗しました。もう一度お試しください。';
}
