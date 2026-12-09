/*!
 * Loads the Rust/WASM map baker (rust/ → liquid_glass_core.wasm) and plugs it into the engine.
 * MIT License (c) 2026 Schnitzze.
 *
 *   import { initWasm } from './liquid-glass-wasm.mjs';
 *   await initWasm();               // optional; without it the identical pure-JS baker is used
 *
 * Output is byte-identical to the JS reference (see rust/tests and tools/golden.mjs).
 */
import LiquidGlass from './liquid-glass.mjs';

let ready = null;
export function initWasm(url) {
  if (ready) return ready;
  ready = (async () => {
    const src = url || new URL('./liquid_glass_core.wasm', import.meta.url);
    let inst;
    if (typeof WebAssembly.instantiateStreaming === 'function' && typeof Response !== 'undefined') {
      try { inst = (await WebAssembly.instantiateStreaming(fetch(src), {})).instance; } catch (e) { /* wrong MIME etc. */ }
    }
    if (!inst) inst = (await WebAssembly.instantiate(await (await fetch(src)).arrayBuffer(), {})).instance;
    const x = inst.exports;
    if (x.lg_param_count() !== 20) throw new Error('liquid_glass_core.wasm: unexpected parameter count');
    const baker = (w, h, r, params) => {
      const bytes = params.byteLength;
      const pp = x.lg_alloc(bytes);
      new Float32Array(x.memory.buffer, pp, params.length).set(params);
      const b = x.lg_bake(w, h, r, pp, params.length);
      x.lg_dealloc(pp, bytes);
      const W = x.lg_width(b), H = x.lg_height(b), n = W * H * 4;
      const grab = (ptr) => new Uint8ClampedArray(new Uint8Array(x.memory.buffer, ptr, n).slice().buffer);
      const out = { W, H, scale: x.lg_scale(b), disp: grab(x.lg_disp(b)), spec: grab(x.lg_spec(b)), shade: grab(x.lg_shade(b)) };
      x.lg_free(b);
      return out;
    };
    LiquidGlass.useWasm(baker);
    return true;
  })().catch((e) => { ready = null; console.warn('[liquid-glass] WASM unavailable, using JS baker:', e && e.message); return false; });
  return ready;
}
export default initWasm;
