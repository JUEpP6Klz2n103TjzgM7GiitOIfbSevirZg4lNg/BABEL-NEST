import init, { Core } from './wasm/pkg/neonmark_core.js';

let initPromise: Promise<void> | null = null;

/** Load the wasm-bindgen module once and construct a fresh business core. */
export async function createCore(deviceId: string): Promise<Core> {
  if (!initPromise) {
    initPromise = init().then(() => undefined);
  }
  await initPromise;
  return new Core(deviceId);
}
