/*!
 * <liquid-glass> — declarative custom element on top of the fused engine.
 * MIT License (c) 2026 Schnitzze.
 *
 *   <script type="module" src="liquid-glass-element.mjs"></script>
 *   <liquid-glass preset="regular" role="navbar">…</liquid-glass>
 *
 * Over live page content it uses the DOM engine (SVG backdrop refraction in Chromium,
 * iOS-measured frosted fallback elsewhere). Give it `background="#hero-img"` to render
 * through the full WebGL2 engine instead (all glass elements sharing that background
 * are drawn by one engine, so they can liquid-merge with `group`).
 */
import LiquidGlass from './liquid-glass.mjs';

const engines = new Map(); // key: background selector | 'dom:<preset>' → { lg, count }
const NUM = ['ior', 'thickness', 'bezel', 'frost', 'disp', 'dispN', 'refr', 'sat', 'bright', 'tintA', 'lightAngle', 'radius', 'group', 'mergeK', 'zoom', 'veil', 'shadowA', 'cornerN'];

function acquire(key, opts) {
  let e = engines.get(key);
  if (!e) { e = { lg: LiquidGlass.create(opts), count: 0 }; engines.set(key, e); }
  e.count++;
  return e.lg;
}
function release(key) {
  const e = engines.get(key);
  if (e && --e.count <= 0) { e.lg.destroy(); engines.delete(key); }
}

class LiquidGlassElement extends HTMLElement {
  static get observedAttributes() { return ['preset', 'role', 'surface', 'tint', 'draggable', 'interactive', 'tone', ...NUM.map((k) => k.toLowerCase())]; }

  connectedCallback() {
    if (!this.style.display && getComputedStyle(this).display === 'inline') this.style.display = 'inline-block';
    this._mount();
  }
  disconnectedCallback() { this._unmount(); }
  attributeChangedCallback() { if (this._lg) { this._unmount(); this._mount(); } }

  _options() {
    const o = {};
    for (const k of NUM) { const v = this.getAttribute(k.toLowerCase()); if (v != null && v !== '' && isFinite(+v)) o[k] = +v; }
    for (const k of ['role', 'surface', 'tint', 'tone']) { const v = this.getAttribute(k); if (v) o[k] = v; }
    if (this.hasAttribute('draggable')) o.draggable = this.getAttribute('draggable') === 'false' ? false : true;
    if (this.getAttribute('interactive') === 'false') o.interactive = false;
    return o;
  }
  _mount() {
    const preset = this.getAttribute('preset') || 'auto';
    const bg = this.getAttribute('background');
    this._key = bg ? 'gl:' + bg + ':' + preset : 'dom:' + preset;
    this._lg = acquire(this._key, bg ? { background: bg, preset } : { engine: 'dom', preset });
    this._lg.add(this, this._options());
  }
  _unmount() {
    if (!this._lg) return;
    this._lg.remove(this);
    release(this._key);
    this._lg = null;
  }
  /** Live-tune the shared engine: el.set({ frost: 4 }) */
  set(params) { this._lg && this._lg.set(params); return this; }
}

if (typeof customElements !== 'undefined' && !customElements.get('liquid-glass')) {
  customElements.define('liquid-glass', LiquidGlassElement);
}
export { LiquidGlassElement };
export default LiquidGlassElement;
