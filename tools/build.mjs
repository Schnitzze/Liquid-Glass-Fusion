// Builds dist/ from src/: injects the GLSL (src/core/shaders.js) into the engine, then emits
//   dist/liquid-glass.js       UMD / <script> (window.LiquidGlass)
//   dist/liquid-glass.mjs      ES module (default + named exports)
//   dist/liquid-glass-element.mjs, dist/react.mjs, dist/liquid-glass.css (copied)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const write = (p, s) => {
  fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
  fs.writeFileSync(path.join(root, p), s);
  console.log('wrote', p.padEnd(32), (Buffer.byteLength(s) / 1024).toFixed(1), 'KB');
};

const ctx = {}; ctx.window = ctx; vm.createContext(ctx);
vm.runInContext(read('src/core/shaders.js'), ctx);
const SH = ctx.LG.SH;
for (const k of ['vert', 'scene', 'down', 'glass']) if (typeof SH[k] !== 'string') throw new Error('missing shader ' + k);

const src = read('src/core/engine.src.js');
const marker = '/*__SHADERS__*/ null';
if (!src.includes(marker)) throw new Error('shader placeholder missing');
const umd = src.replace(marker, JSON.stringify({ vert: SH.vert, scene: SH.scene, down: SH.down, glass: SH.glass }));
write('dist/liquid-glass.js', umd);

// ESM: run the same factory, without touching globals.
const head = umd.indexOf('function () {\n  \'use strict\';');
const tail = umd.lastIndexOf('});');
if (head < 0 || tail < 0) throw new Error('could not find UMD factory');
const banner = umd.slice(0, umd.indexOf('(function (root, factory)'));
const body = umd.slice(head, tail + 1);
const esm = `${banner}const LiquidGlass = (${body})();
export default LiquidGlass;
export const { create, recommend, presets, defaults, bakeMaps, Spring, supports, version } = LiquidGlass;
`;
write('dist/liquid-glass.mjs', esm);

for (const f of ['liquid-glass-element.mjs', 'liquid-glass-wasm.mjs', 'react.mjs', 'liquid-glass.css', 'index.d.ts']) write('dist/' + f, read('src/' + f));
// Prebuilt WASM (committed under prebuilt/ so the JS build needs no Rust toolchain; rebuild with tools/build-wasm.sh)
const wasm = path.join(root, 'prebuilt/liquid_glass_core.wasm');
if (fs.existsSync(wasm)) { fs.copyFileSync(wasm, path.join(root, 'dist/liquid_glass_core.wasm')); console.log('wrote', 'dist/liquid_glass_core.wasm'.padEnd(32), (fs.statSync(wasm).size / 1024).toFixed(1), 'KB'); }
