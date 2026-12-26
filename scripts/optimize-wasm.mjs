#!/usr/bin/env node
/**
 * Optimize the wasm-bindgen output with wasm-opt (-Oz).
 *
 * wasm-pack's bundled wasm-opt is older than the Wasm features emitted by the
 * current Rust toolchain, so wasm-pack runs with `wasm-opt = false`. This step
 * uses the npm `wasm-opt` binary (Binaryen >= 132) instead.
 *
 * Override the binary with WASM_OPT_PATH if needed.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INPUT = path.join(ROOT, 'src/lib/wasm/pkg/neonmark_core_bg.wasm');
const OUTPUT = `${INPUT}.opt.wasm`;

const binary =
  process.env.WASM_OPT_PATH ||
  path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'wasm-opt.cmd' : 'wasm-opt');

if (!existsSync(INPUT)) {
  console.error(`[wasm-opt] input not found: ${INPUT}`);
  process.exit(1);
}

const args = [
  INPUT,
  '-o',
  OUTPUT,
  '-Oz',
  '--strip-debug',
  '--strip-producers',
  // Features enabled by current Rust wasm32-unknown-unknown output.
  '--enable-bulk-memory',
  '--enable-nontrapping-float-to-int',
  '--enable-sign-ext',
  '--enable-mutable-globals',
  '--enable-reference-types',
  '--enable-multivalue',
  '--enable-simd',
];

const result = spawnSync(binary, args, { stdio: 'inherit' });
if (result.status !== 0) {
  rmSync(OUTPUT, { force: true });
  console.error(
    '[wasm-opt] failed. Ensure the wasm-opt binary is available (npm install, or set WASM_OPT_PATH).',
  );
  process.exit(result.status ?? 1);
}
renameSync(OUTPUT, INPUT);
console.log('[wasm-opt] optimized src/lib/wasm/pkg/neonmark_core_bg.wasm with -Oz');
