/* tslint:disable */
/* eslint-disable */

/**
 * Stateful business core exposed to TypeScript.
 *
 * All methods returning JSON return freshly serialized data. Error values are
 * JS strings carrying a stable machine-readable code (e.g. `INVALID_URL`).
 */
export class Core {
    free(): void;
    [Symbol.dispose](): void;
    add_bookmark(op_id: string, url: string, title: string, tags_json: string, now_ms: number): string;
    add_reading(op_id: string, url: string, title: string, now_ms: number): string;
    /**
     * Idempotently merge remote ops using LWW and return a snapshot JSON.
     */
    apply_ops(ops_json: string): string;
    complete_reading(op_id: string, target: string, now_ms: number): string;
    delete_bookmark(op_id: string, target: string, now_ms: number): string;
    delete_reading(op_id: string, target: string, now_ms: number): string;
    /**
     * Replace the in-memory op set (startup / IndexedDB restore) and return a
     * snapshot JSON string.
     */
    load_ops(ops_json: string): string;
    constructor(device_id: string);
    reopen_reading(op_id: string, target: string, now_ms: number): string;
    set_device_id(device_id: string): void;
    snapshot(): string;
    update_bookmark(op_id: string, target: string, url: string, title: string, tags_json: string, now_ms: number): string;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_core_free: (a: number, b: number) => void;
    readonly core_add_bookmark: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number) => void;
    readonly core_add_reading: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly core_apply_ops: (a: number, b: number, c: number, d: number) => void;
    readonly core_complete_reading: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly core_delete_bookmark: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly core_delete_reading: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly core_load_ops: (a: number, b: number, c: number, d: number) => void;
    readonly core_new: (a: number, b: number) => number;
    readonly core_reopen_reading: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly core_set_device_id: (a: number, b: number, c: number) => void;
    readonly core_snapshot: (a: number, b: number) => void;
    readonly core_update_bookmark: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => void;
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export3: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export4: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
