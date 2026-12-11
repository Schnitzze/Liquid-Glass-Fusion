/*!
 * liquid-glass.js — The Best Liquid Glass
 * Physically based Liquid Glass for the web: Snell refraction on a squircle bevel,
 * spectral dispersion, Fresnel reflection, content-tinted specular, liquid merging.
 * MIT License. Core engine: (c) 2026 lzq20121022-tech (the-best-liquid-glass).
 * Fusion patches (reduced motion, increased contrast, live a11y, CSS corner-shape,
 * iOS-measured fallback rim from glisse by Kelvin Zhang, ESM build): (c) 2026 Schnitzze.
 *
 * Two engines:
 *   - "webgl": glass over an image / video / canvas / gradient background. Full fidelity, all browsers with WebGL2.
 *   - "dom":   glass over live page content. Real refraction via SVG backdrop-filter in Chromium,
 *              automatic frosted fallback in Safari / Firefox.
 *
 *   const lg = LiquidGlass.create({ background: '#hero-img', preset: 'auto' });
 *   lg.add('.glass-nav', { role: 'navbar' });
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LiquidGlass = api;
})(typeof self !== 'undefined' ? self : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  const SH = /*__SHADERS__*/ null;

  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const hexRGB = (h) => {
    let s = String(h || '#ffffff').trim().replace('#', '');
    if (s.length === 8) s = s.slice(0, 6);          // #rrggbbaa: alpha comes from tintA, keep the rgb
    else if (s.length === 4) s = s.slice(0, 3);     // #rgba
    if (s.length === 3) s = s.split('').map((c) => c + c).join('');
    if (!/^[0-9a-f]{6}$/i.test(s)) return [1, 1, 1]; // unusable color → neutral tint, not black
    const n = parseInt(s, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const $ = (q) => (typeof q === 'string' ? document.querySelector(q) : q);
  const $$ = (q) => (typeof q === 'string' ? Array.from(document.querySelectorAll(q)) : q instanceof Element ? [q] : Array.from(q || []));
  /* A single NaN/Infinity in a numeric option does not degrade gracefully: it is copied into the
     uniform arrays and spreads through the merge weights (and the CSS strings), blanking the whole
     group. Drop such values with a warning instead of drawing garbage. */
  const cleanParams = (src, label) => {
    const out = {};
    for (const k in src) {
      const v = src[k];
      if (typeof v === 'number' && !isFinite(v)) { console.warn('[liquid-glass] ignoring non-finite ' + label + '.' + k + ' (' + v + ')'); continue; }
      out[k] = v;
    }
    return out;
  };

  /* Fusion: ONE setting for how opaque the glass looks. 0 = clear, 1 = heavily frosted.
     It drives blur (frost) and the adaptive veil together, like the opacity control in Apple's own tools. */
  const applyOpacity = (p) => {
    if (p && p.opacity != null) {
      const v = clamp(+p.opacity, 0, 1);
      p = Object.assign({}, p, { frost: 1 + v * 17, veil: 0.02 + v * 0.34 });
      delete p.opacity;
    }
    return p;
  };
  /* Fusion: morph (FLIP + materialize). The target animates from the source's box to its own box with a
     slightly bouncy ease, while the source dematerializes and the target's content fades in late. */
  const morph = (engine, from, to, opt) => {
    const A = $(from), B = $(to);
    if (!A || !B) return Promise.resolve();
    const open = opt.open !== false, dur = opt.duration || 480;
    const reduce = REDUCED_MOTION;
    const kids = Array.from(B.children);
    const ease = 'cubic-bezier(.2,.9,.25,1.12)';
    const box = (e) => e.getBoundingClientRect();
    const run = (el, a, b, fwd) => {
      const ra = box(a), rb = box(b);
      const sx = ra.width / Math.max(rb.width, 1), sy = ra.height / Math.max(rb.height, 1);
      const dx = ra.left + ra.width / 2 - (rb.left + rb.width / 2), dy = ra.top + ra.height / 2 - (rb.top + rb.height / 2);
      const t0 = `translate(${dx}px,${dy}px) scale(${sx},${sy})`;
      return el.animate(fwd ? [{ transform: t0 }, { transform: 'none' }] : [{ transform: 'none' }, { transform: t0 }], { duration: reduce ? 1 : dur, easing: fwd ? ease : 'cubic-bezier(.4,0,.6,1)', fill: 'both' });
    };
    if (open) {
      engine.show(B, true);
      B.style.pointerEvents = '';
      kids.forEach((k) => k.animate([{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], { duration: reduce ? 1 : dur, fill: 'backwards' }));
      const an = run(B, A, B, true);
      setTimeout(() => engine.show(A, false), dur * 0.12);
      return an.finished.then(() => { an.cancel(); });
    }
    engine.show(A, true);
    kids.forEach((k) => k.animate([{ opacity: 1 }, { opacity: 0, offset: 0.4 }, { opacity: 0 }], { duration: reduce ? 1 : dur * 0.8, fill: 'forwards' }));
    const an = run(B, A, B, false);
    setTimeout(() => engine.show(B, false), dur * 0.55);
    return an.finished.then(() => { an.cancel(); kids.forEach((k) => k.getAnimations().forEach((x) => x.cancel())); });
  };
  /* Fusion: write the materialize state to the element (content fades in late, visibility off when fully gone). */
  const setMat = (it, m) => {
    const el = it.el;
    if (it.o.lift) {
      const v = m.toFixed(2); if (it._lv !== v) { it._lv = v; el.style.setProperty('--lg-lift', v); }
      return;
    }
    const v = m.toFixed(2); if (it._mv === v) return; it._mv = v;
    el.style.setProperty('--lg-m', v);
    const gone = m < 0.004;
    if (gone !== it._gone) { it._gone = gone; el.style.visibility = gone ? 'hidden' : ''; }
    el.style.opacity = m >= 0.995 ? '' : String(sstep(0.35, 1, m));
  };
  /* Fusion perf: tight scissor boxes (canvas px) around every shape + its shadow/merge margin. */
  const glassRects = (shapes, k, P, cw, ch) => {
    const mg = (Math.max(P.mergeK, P.shadowR * 1.2 + Math.abs(P.shadowY), 8) + 8) * k;
    let rs = [];
    for (const s of shapes) {
      if (s.op === 0) continue;
      const hw = (s.w / 2) * (1 + Math.abs(s.s || 0)) * k + mg, hh = (s.h / 2) * (1 + Math.abs(s.s || 0)) * k + mg;
      const x0 = Math.max(0, Math.floor(s.x * k - hw)), x1 = Math.min(cw, Math.ceil(s.x * k + hw));
      const y0 = Math.max(0, Math.floor(s.y * k - hh)), y1 = Math.min(ch, Math.ceil(s.y * k + hh));
      if (x1 > x0 && y1 > y0) rs.push([x0, y0, x1, y1]);
    }
    for (let again = true; again;) {                  // merge overlapping boxes so no pixel is shaded twice
      again = false;
      for (let i = 0; i < rs.length && !again; i++) for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i], b = rs[j];
        if (a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]) { rs[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]; rs.splice(j, 1); again = true; break; }
      }
    }
    let area = 0; for (const r of rs) area += (r[2] - r[0]) * (r[3] - r[1]);
    return area > cw * ch * 0.8 ? null : rs;          // nearly full screen: scissoring would not pay off
  };
  /* Fusion: default motion is firm (Apple-like: no jelly stretch, no press zoom). motion: 'liquid' restores the springy jelly. */
  const firmDefaults = function (o) {
    if (this.opts.motion === 'liquid') return;
    if (o.jelly == null) o.jelly = 0;               // no gel stretch; press zoom + glow stay (Apple's interactive())
  };
  /* Fusion: when the user asks for reduced motion every spring settles instantly and jelly is off. */
  let REDUCED_MOTION = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  class Spring {
    constructor(v, response = 0.35, damping = 0.8) { this.v = v; this.t = v; this.vel = 0; this.k = (2 * Math.PI / response) ** 2; this.c = (4 * Math.PI * damping) / response; }
    step(dt) {
      if (REDUCED_MOTION) { this.v = this.t; this.vel = 0; return; }
      const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
      for (let i = 0; i < n; i++) { const a = this.k * (this.t - this.v) - this.c * this.vel; this.vel += a * h; this.v += this.vel * h; }
    }
  }

  /* ------------------------------------------------------------------ *
   * Parameters
   * ------------------------------------------------------------------ */
  const DEFAULTS = {
    ior: 1.5,          // index of refraction (1.0 = no bend, 1.5 = glass, 2.4 = diamond)
    thickness: 44,     // px, height of the dome
    bezel: 30,         // px, width of the curved rim where lensing happens
    base: 0,           // px, extra flat slab under the dome (sharper rim refraction)
    refr: 1.2,         // refraction multiplier (negative = concave look)
    profile: 0,        // 0 convex squircle, 1 convex circle, 2 lip
    disp: 0.16,        // dispersion: IOR spread across the visible spectrum
    dispN: 10,         // spectral samples (1 = off)
    frost: 0.5,        // px, backdrop blur sigma (Apple's glass is mostly clear)
    sat: 1.35,         // vibrancy (saturation of what is behind)
    bright: 1.04,
    tint: '#ffffff', tintA: 0,
    lightAngle: -135,  // degrees, screen space (−135 = light from top-left)
    rimI: 0.8, rimW: 1.3, rimFar: 0.6,
    glareI: 0.55, glareR: 9, glareConv: 2.6, glareFar: 0.55,
    fresnel: 0.5,
    shadowA: 0.22, shadowR: 24, shadowY: 8,
    contact: 1.2,      // shadow under the glass refracted into the rim (grey inner ring on light backgrounds)
    noInvert: true,    // keep samples on their side of the medial axis (bars); false = real-glass inversion (Siri-style droplets)
    mergeK: 0,         // px, liquid merge distance for elements in the same group
    cornerN: 3.25,     // superellipse exponent of corners (≈3.25 ≈ iOS continuous corners)
    adapt: 1,          // light/dark adaptivity strength
    veil: 0.035,       // adaptive veil amount
    zoom: 1,           // center magnification
    interactive: true, // press = energize + glow
    maxDpr: 2,
  };
  const PRESETS = {
    default: { frost: 7, veil: 0.14, sat: 1.5, bright: 1.03, ior: 1.45, thickness: 22, bezel: 16, refr: 1.0, disp: 0.05, dispN: 5, rimI: 1.0, rimW: 1.2, rimFar: 0.55, glareI: 0.3, glareR: 7, contact: 0.8, shadowA: 0.16, shadowR: 28, shadowY: 10, noInvert: true },   // = apple: the firm iOS 26 look is the library default
    regular: { frost: 9, veil: 0.32, sat: 1.45, disp: 0.04, dispN: 5, refr: 0.9, contact: 1.5, shadowA: 0.12 },   // Apple HIG Regular: blur + luminosity
    clear: { frost: 3, veil: 0.08, adapt: 0, bright: 1.06, sat: 1.15, disp: 0.1, dispN: 9 },                      // Apple HIG Clear: translucent, moderate blur
    thick: { frost: 12, veil: 0.14, sat: 1.5, thickness: 54, bezel: 36, refr: 1.25, disp: 0.06, shadowA: 0.28 },
    apple: { frost: 7, veil: 0.14, sat: 1.5, bright: 1.03, ior: 1.45, thickness: 22, bezel: 16, refr: 1.0, disp: 0.05, dispN: 5, rimI: 1.0, rimW: 1.2, rimFar: 0.55, glareI: 0.3, glareR: 7, contact: 0.8, shadowA: 0.16, shadowR: 28, shadowY: 10, noInvert: true }, // firm iOS 26 look: thin lens at the rim, flat interior, vibrant blur; pair with jelly:0
    liquid: { frost: 1.2, veil: 0.02, sat: 1.3, disp: 0.22, dispN: 12, refr: 1.5, thickness: 50, bezel: 34, ior: 1.55, rimI: 0.95, glareI: 0.7, contact: 1.3, shadowA: 0.2 }, // iOS 26 look: near-clear, strong edge lensing, bright rim
    prism: { frost: 0, veil: 0.01, disp: 0.36, dispN: 16, refr: 1.6, thickness: 52, bezel: 34, ior: 1.6, glareI: 0.7 },
    subtle: { frost: 5, refr: 0.7, disp: 0.03, dispN: 3, rimI: 0.45, glareI: 0.4, shadowA: 0.14, contact: 0.6 },
    tinted: { frost: 5, tint: '#0a84ff', tintA: 0.3, veil: 0.04 },
    crystal: { frost: 0, veil: 0, sat: 1.1, disp: 0.14, dispN: 16, refr: 1.3, thickness: 90, bezel: 70, profile: 1, noInvert: false, zoom: 1.25, lightAngle: -100, rimI: 0.9, glareI: 0.9, glareR: 18, glareFar: 1.2, fresnel: 0.6 },
  };

  /* ------------------------------------------------------------------ *
   * recommend(scene) — scene description → parameters.
   * The heuristics mirror how Apple chooses between Regular / Clear materials.
   * ------------------------------------------------------------------ */
  function recommend(desc) {
    const d = Object.assign({ surface: 'photo', brightness: 0.5, busyness: 0.5, role: 'auto', size: null, emphasis: 'normal', motion: 'static', hasText: null }, desc || {});
    const w = d.size ? d.size.w || d.size.width || 200 : 200;
    const h = d.size ? d.size.h || d.size.height || 60 : 60;
    let role = d.role;
    if (role === 'auto') {
      const m = Math.min(w, h), M = Math.max(w, h);
      role = m <= 64 && M <= 80 ? 'button' : m <= 90 && M / m > 3 ? 'navbar' : M > 420 || m > 220 ? 'panel' : 'card';
    }
    const p = {};
    const half = Math.min(w, h) / 2;
    // 1) role → geometry & material weight
    if (role === 'button' || role === 'toggle' || role === 'badge') {
      Object.assign(p, { bezel: Math.min(half, 22), thickness: Math.min(half, 22) * 1.4, frost: 0, rimI: 0.8, glareI: 0.55, shadowA: 0.2, shadowR: 16, shadowY: 5 });
    } else if (role === 'navbar' || role === 'tabbar' || role === 'toolbar') {
      Object.assign(p, { bezel: Math.min(half * 0.95, 30), thickness: 44, frost: 0.6, rimI: 0.8, glareI: 0.55, shadowA: 0.22 });
    } else if (role === 'lens' || role === 'magnifier') {
      Object.assign(p, { bezel: Math.min(half * 0.7, 40), thickness: 54, frost: 0, refr: 1.4, disp: 0.18, dispN: 12, zoom: 1.18, veil: 0, rimI: 0.9, glareI: 0.7 });
    } else if (role === 'panel' || role === 'sheet' || role === 'sidebar' || role === 'menu') {
      Object.assign(p, { bezel: Math.min(half * 0.5, 34), thickness: 48, frost: 3, veil: 0.07, sat: 1.45, shadowA: 0.28, shadowR: 36, shadowY: 12, glareR: 16 });
    } else { // card
      Object.assign(p, { bezel: Math.min(half * 0.6, 32), thickness: 46, frost: 1, veil: 0.05, shadowA: 0.24, shadowR: 28, shadowY: 10 });
    }
    const hasText = d.hasText !== null ? d.hasText : role !== 'lens';
    // 2) what is behind
    const s = d.surface;
    if (s === 'photo' || s === 'video' || s === 'gradient' || s === 'map' || s === '3d') {
      // Clear material: keep the lensing visible, add only the frost legibility requires.
      p.frost = role === 'lens' ? 0 : hasText ? Math.max(0, (p.frost || 0) * 0.5 + d.busyness * 1.2) : (p.frost || 0) * 0.25;
      p.veil = Math.min(p.veil == null ? 0.05 : p.veil, 0.035 + (hasText ? d.busyness * 0.05 : 0));
      p.disp = p.disp == null ? 0.18 : p.disp;
      p.dispN = p.dispN == null ? 10 : p.dispN;
      p.sat = p.sat == null ? 1.2 : p.sat;
      if (s === 'video' || d.motion === 'video') p.frost = Math.min(p.frost, 4);
    } else if (s === 'text' || s === 'ui' || s === 'list') {
      // Busy high-frequency content: Regular material, calmer fringes.
      p.frost = Math.max(p.frost || 0, role === 'lens' ? 0 : 0.6 + d.busyness * 1.4);
      p.disp = role === 'lens' ? 0.18 : 0.12;
      p.dispN = role === 'lens' ? 12 : 9;
      p.veil = Math.max(p.veil == null ? 0.05 : p.veil, 0.05);
    } else if (s === 'solid' || s === 'flat') {
      // Nothing to refract: definition must come from rim light and shadow.
      p.rimI = 0.95; p.glareI = 0.7; p.shadowA = Math.max(p.shadowA || 0.2, 0.28); p.disp = 0.12; p.dispN = 9;
      p.frost = Math.min(p.frost || 0, 4); p.fresnel = 0.6; p.contact = 1.6;
    }
    // 3) brightness → appearance
    const b = d.brightness;
    const tone = b > 0.58 ? 'light' : b < 0.42 ? 'dark' : (d.theme === 'dark' ? 'dark' : 'light');
    if (tone === 'dark') { p.rimI = Math.max(p.rimI || 0.8, 0.88); p.glareI = Math.max(p.glareI || 0.55, 0.65); p.shadowA = Math.min(p.shadowA || 0.22, 0.3) + 0.05; }
    else { p.shadowA = (p.shadowA || 0.22) + 0.03; }
    // 4) emphasis
    if (d.emphasis === 'showcase') { p.disp = Math.max(p.disp || 0.16, 0.28); p.dispN = 14; p.refr = Math.max(p.refr || 1, 1.3); p.frost = Math.min(p.frost || 0, 2); }
    else if (d.emphasis === 'subtle') { p.disp = Math.min(p.disp == null ? 0.16 : p.disp, 0.07); p.refr = Math.min(p.refr || 1, 0.8); p.rimI = Math.min(p.rimI || 0.55, 0.45); }
    // 5) motion / perf
    if (d.motion === 'scrolling' || d.motion === 'video') p.dispN = Math.min(p.dispN || 10, 9);
    p.frost = Math.round(p.frost * 2) / 2;
    for (const key in p) if (typeof p[key] === 'number') p[key] = Math.round(p[key] * 1000) / 1000;
    return { params: p, tone, role, material: (p.frost || 0) <= 1.5 ? 'clear' : 'regular' };
  }

  function spectral(P) {
    const N = P.disp <= 0.0001 ? 1 : Math.max(1, Math.min(16, Math.round(P.dispN)));
    const dw = new Float32Array(64);
    if (N <= 1) { dw.set([1, 1, 1, 0.5], 0); return { dw, N: 1 }; }
    const g = (x, m, s) => Math.exp(-0.5 * ((x - m) / s) ** 2);
    let sr = 0, sg = 0, sb = 0;
    const a = [];
    for (let i = 0; i < N; i++) {
      const t = i / (N - 1);
      const r = g(t, 0.1, 0.2) + 0.16 * g(t, 1, 0.12), gg = g(t, 0.5, 0.18), bb = g(t, 0.88, 0.18);
      a.push([r, gg, bb, t]); sr += r; sg += gg; sb += bb;
    }
    a.forEach((v, i) => dw.set([v[0] / sr, v[1] / sg, v[2] / sb, v[3]], i * 4));
    return { dw, N };
  }

  function parseRadius(el, w, h) {
    const cs = getComputedStyle(el);
    const v = cs.borderTopLeftRadius || '0';
    let r = parseFloat(v) || 0;
    if (v.includes('%')) r = (r / 100) * Math.min(w, h);
    return Math.min(r, Math.min(w, h) / 2);
  }
  /* Fusion (from glisse): honour CSS `corner-shape` so the glass outline matches the box exactly.
     round = circle (n=2), squircle = superellipse(2) (n=4), superellipse(K) → n = 2^K. */
  function cssCornerN(el) {
    try {
      const v = (getComputedStyle(el).getPropertyValue('corner-shape') || '').trim().split(/\s+(?![^(]*\))/)[0];
      if (!v) return null;
      if (v === 'round') return 2;
      if (v === 'squircle') return 4;
      const m = v.match(/^superellipse\(\s*(-?[\d.]+|infinity)\s*\)$/);
      if (m) return m[1] === 'infinity' ? 12 : clamp(Math.pow(2, parseFloat(m[1])), 2, 12);
    } catch (e) { /* unsupported */ }
    return null;
  }
  function guessRole(w, h) {
    const m = Math.min(w, h), M = Math.max(w, h);
    return m <= 64 && M <= 80 ? 'button' : m <= 90 && M / m > 3 ? 'navbar' : M > 420 || m > 220 ? 'panel' : 'card';
  }
  function pageTone(el) {
    let n = el && el.parentElement;
    while (n) {
      const cs = getComputedStyle(n);
      /* Fusion fix: a gradient background used to be skipped, so glass over a light gradient on a
         dark page was toned dark. Average the gradient's colour stops instead. */
      const gi = cs.backgroundImage;
      if (gi && gi !== 'none' && /gradient/.test(gi)) {
        const stops = Array.from(gi.matchAll(/rgba?\(([^)]+)\)/g)).map((x) => x[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat)).filter((v) => v.length < 4 || v[3] > 0.3);
        if (stops.length) {
          const L = stops.reduce((a, v) => a + lum([v[0] / 255, v[1] / 255, v[2] / 255]), 0) / stops.length;
          return L > 0.5 ? 'light' : 'dark';
        }
      }
      const c = cs.backgroundColor;
      const m = c && c.match(/rgba?\(([^)]+)\)/);
      if (m) {
        const v = m[1].split(',').map(parseFloat);
        if (v.length < 4 || v[3] > 0.5) return lum([v[0] / 255, v[1] / 255, v[2] / 255]) > 0.5 ? 'light' : 'dark';
      }
      n = n.parentElement;
    }
    return window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  /* Fusion (from Schnitzze/Liquid-Glass): mirror the resolved optics on the element as --lg-* custom
     properties, so CSS can theme from them and devtools show what each glass is using. */
  const VAR_KEYS = { ior: '', thickness: 'px', bezel: 'px', refr: '', disp: '', frost: 'px', sat: '', veil: '', tintA: '', rimI: '', glareI: '', lightAngle: 'deg' };
  const varName = (k) => '--lg-' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
  function exposeVars(el, P) { for (const k in VAR_KEYS) if (P[k] != null) el.style.setProperty(varName(k), P[k] + VAR_KEYS[k]); }
  function clearVars(el) { for (const k in VAR_KEYS) el.style.removeProperty(varName(k)); }
  function setTone(el, tone) {
    if (el.dataset.lgTone === tone) return;
    el.dataset.lgTone = tone;
    el.style.setProperty('--lg-fg', tone === 'light' ? '#0b0b0f' : '#ffffff');
    el.style.setProperty('--lg-fg-2', tone === 'light' ? 'rgba(11,11,15,.6)' : 'rgba(255,255,255,.7)');
    el.style.setProperty('--lg-pill', tone === 'light' ? 'rgba(0,0,0,.075)' : 'rgba(255,255,255,.16)');
  }
  /* remove()/destroy() must hand the element back exactly as it was: the tone attribute and the
     --lg-* variables would otherwise stay behind and keep recolouring the page's own text. */
  function clearTone(el) {
    delete el.dataset.lgTone;
    el.style.removeProperty('--lg-fg');
    el.style.removeProperty('--lg-fg-2');
    el.style.removeProperty('--lg-pill');
  }

  /* ================================================================== *
   * Motion — the animation layer shared by both engines
   *   press: energize (springy scale) + glow at the touch point
   *   drag:  spring-follow, jelly stretch along the velocity, throw with
   *          inertia, rubber-band bounds, snap points, axis lock, snap-back
   * ================================================================== */
  const emit = (el, name, detail) => el.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }));
  // stretch is axis-symmetric: fold the angle difference into ±90° so reversing never flips the axis
  const easeAngle = (a, b, t) => {
    let d = (((b - a + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    if (d > Math.PI / 2) d -= Math.PI;
    if (d < -Math.PI / 2) d += Math.PI;
    return a + d * t;
  };
  // press-and-pull: damped displacement (the further you pull, the harder it gets), ~16 px max
  const taffy = (dx, dy, max = 16, k = 70) => {
    const m = Math.hypot(dx, dy);
    if (m < 0.01) return [0, 0];
    const r = max * (1 - 1 / (m / k + 1));
    return [(dx / m) * r, (dy / m) * r];
  };
  class Jelly {
    constructor(scale = 1) { this.amt = new Spring(0, 0.34, 0.46); this.ang = 0; this.scale = scale; this.vx = 0; this.vy = 0; }
    /** vx, vy: velocity (px/s); hold: optional sustained displacement {x, y} (stretch while pulled) */
    update(vx, vy, dt, hold) {
      const a = 1 - Math.exp(-dt / 0.06);              // low-pass: removes pointer sampling jitter
      this.vx += (vx - this.vx) * a;
      this.vy += (vy - this.vy) * a;
      const sp = Math.hypot(this.vx, this.vy);
      let target = clamp(sp / 2800, 0, 0.28), dir = sp > 40 ? Math.atan2(this.vy, this.vx) : null;
      if (hold) {
        const h = Math.hypot(hold.x, hold.y), ht = clamp(h / 90, 0, 0.18);
        if (ht > target) { target = ht; dir = Math.atan2(hold.y, hold.x); }
      }
      if (dir !== null) this.ang = easeAngle(this.ang, dir, 1 - Math.exp(-dt / 0.045));
      this.amt.t = target * this.scale;
      this.amt.step(dt);
    }
    get() {
      let a = this.amt.v, ang = this.ang;
      if (a < 0) { ang += Math.PI / 2; a = -a * 0.8; }
      return { sa: ang, s: Math.min(a, 0.45) };
    }
  }
  function retune(sp, response, damping) { sp.k = (2 * Math.PI / response) ** 2; sp.c = (4 * Math.PI * damping) / response; }
  function boundsRect(b, el, host) {
    if (b === false || b === null) return null;
    if (b === 'window') return { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    let e = null;
    if (b instanceof Element) e = b;
    else if (b === 'parent') e = el.parentElement;
    else if (typeof b === 'string' && b !== 'container') e = $(b);
    else e = host || el.offsetParent || el.parentElement;
    return e ? e.getBoundingClientRect() : null;
  }

  class Motion {
    constructor(el, o, host) {
      this.el = el; this.o = o; this.host = host;
      this.ox = new Spring(0, 0.2, 0.74); this.oy = new Spring(0, 0.2, 0.74);
      this.press = new Spring(0, 0.3, 0.55);
      this.jelly = new Jelly(REDUCED_MOTION ? 0 : o.jelly == null ? 1 : o.jelly);
      this.pressScale = o.pressScale == null ? (o.draggable ? 0.06 : 0.05) : o.pressScale;
      const d = o.draggable;
      this.drag = d ? Object.assign({ bounds: 'container', inertia: true, snapBack: false, axis: null, snap: null }, d === true ? {} : d) : null;
      this.saved = { translate: el.style.translate, scale: el.style.scale, touchAction: el.style.touchAction, cursor: el.style.cursor, userSelect: el.style.userSelect, webkitUserSelect: el.style.webkitUserSelect };
      if (this.drag) { el.style.touchAction = 'none'; el.style.cursor = 'grab'; el.style.userSelect = 'none'; el.style.webkitUserSelect = 'none'; }
      this.pid = null;
      this._down = (e) => this.down(e);
      this._move = (e) => this.move(e);
      this._up = (e) => this.up(e);
      el.addEventListener('pointerdown', this._down);
      el.addEventListener('pointermove', this._move);
      window.addEventListener('pointerup', this._up);
      window.addEventListener('pointercancel', this._up);
      this.last = '';
    }
    down(e) {
      if (e.button) return;
      this.pid = e.pointerId;
      this.press.t = 1;
      this.pull0 = { x: e.clientX, y: e.clientY };
      if (this.host.glow) this.host.glow(e, true);
      if (!this.drag) { if (this.o.pull !== false) { retune(this.ox, 0.24, 0.5); retune(this.oy, 0.24, 0.5); } return; }
      e.preventDefault();
      try { this.el.setPointerCapture(e.pointerId); } catch (err) { /* synthetic event */ }
      this.dragging = true;
      this.start = { x: e.clientX, y: e.clientY, ox: this.ox.t, oy: this.oy.t };
      this.samples = [{ x: e.clientX, y: e.clientY, t: performance.now() }];
      this.lim = this.limits();
      retune(this.ox, 0.18, 0.74); retune(this.oy, 0.18, 0.74);
      this.el.style.cursor = 'grabbing';
      emit(this.el, 'lg:dragstart', { x: this.ox.t, y: this.oy.t });
    }
    move(e) {
      if (e.pointerId !== this.pid) return;
      if (this.host.glow) this.host.glow(e);
      if (!this.dragging) {
        if (!this.drag && this.o.pull !== false && this.pull0) {
          const [tx, ty] = taffy(e.clientX - this.pull0.x, e.clientY - this.pull0.y);
          this.ox.t = tx; this.oy.t = ty;
        }
        return;
      }
      const now = performance.now();
      this.samples.push({ x: e.clientX, y: e.clientY, t: now });
      while (this.samples.length > 2 && now - this.samples[0].t > 90) this.samples.shift();
      let tx = this.start.ox + (e.clientX - this.start.x), ty = this.start.oy + (e.clientY - this.start.y);
      if (this.drag.axis === 'x') ty = this.start.oy;
      if (this.drag.axis === 'y') tx = this.start.ox;
      if (this.lim) { tx = this.rubber(tx, this.lim.minX, this.lim.maxX); ty = this.rubber(ty, this.lim.minY, this.lim.maxY); }
      this.ox.t = tx; this.oy.t = ty;
      emit(this.el, 'lg:drag', { x: tx, y: ty });
    }
    up(e) {
      if (e.pointerId !== this.pid) return;
      this.pid = null;
      this.press.t = 0;
      if (this.host.glow) this.host.glow(e, false);
      if (!this.drag) { this.ox.t = 0; this.oy.t = 0; }
      if (!this.dragging) return;
      this.dragging = false;
      const s = this.samples, a = s[0], b = s[s.length - 1];
      const dts = Math.max(0.016, (b.t - a.t) / 1000);
      let vx = (b.x - a.x) / dts, vy = (b.y - a.y) / dts;
      if (performance.now() - b.t > 80) vx = vy = 0;
      if (this.drag.axis === 'x') vy = 0;
      if (this.drag.axis === 'y') vx = 0;
      let tx = this.ox.t, ty = this.oy.t;
      if (this.drag.snapBack) { tx = 0; ty = 0; }
      else {
        if (this.drag.inertia) { tx += vx * 0.16; ty += vy * 0.16; }
        if (this.lim) { tx = clamp(tx, this.lim.minX, this.lim.maxX); ty = clamp(ty, this.lim.minY, this.lim.maxY); }
        const sn = this.drag.snap;
        if (typeof sn === 'function') { const p = sn({ x: tx, y: ty, vx, vy }); if (p) { tx = p.x; ty = p.y; } }
        else if (Array.isArray(sn) && sn.length) {
          let best = sn[0], bd = Infinity;
          for (const p of sn) { const dd = Math.hypot(p.x - tx, p.y - ty); if (dd < bd) { bd = dd; best = p; } }
          tx = best.x; ty = best.y;
        }
      }
      retune(this.ox, 0.5, 0.68); retune(this.oy, 0.5, 0.68);
      this.ox.t = tx; this.oy.t = ty;
      this.el.style.cursor = 'grab';
      emit(this.el, 'lg:dragend', { x: tx, y: ty, vx, vy });
    }
    limits() {
      const br = boundsRect(this.drag.bounds, this.el, this.host.boundsEl);
      if (!br) return null;
      const r = this.el.getBoundingClientRect();
      const lx = r.left - this.ox.v, rx = r.right - this.ox.v, ty = r.top - this.oy.v, by = r.bottom - this.oy.v;
      return { minX: br.left - lx, maxX: Math.max(br.left - lx, br.right - rx), minY: br.top - ty, maxY: Math.max(br.top - ty, br.bottom - by) };
    }
    rubber(v, lo, hi) {
      const f = (o) => (1 - 1 / ((o * 0.5) / 300 + 1)) * 300;
      return v < lo ? lo - f(lo - v) : v > hi ? hi + f(v - hi) : v;
    }
    moveTo(x, y, animate = true) {
      this.ox.t = x; this.oy.t = y;
      if (!animate) { this.ox.v = x; this.oy.v = y; this.ox.vel = 0; this.oy.vel = 0; }
    }
    get busy() {
      return this.dragging || Math.abs(this.ox.vel) + Math.abs(this.oy.vel) > 0.5 ||
        Math.abs(this.ox.t - this.ox.v) + Math.abs(this.oy.t - this.oy.v) > 0.05 ||
        Math.abs(this.press.t - this.press.v) > 0.002 || Math.abs(this.press.vel) > 0.01 || Math.abs(this.jelly.amt.v) > 0.002;
    }
    /** advances springs and writes CSS; cssJelly approximates the jelly with an axis-aligned CSS scale (DOM engine). */
    step(dt, cssJelly) {
      this.ox.step(dt); this.oy.step(dt); this.press.step(dt);
      this.jelly.update(this.ox.vel, this.oy.vel, dt, this.drag ? null : { x: this.ox.v, y: this.oy.v });
      const j = this.jelly.get();
      const p = 1 + this.pressScale * this.press.v;
      let sx = p, sy = p;
      if (cssJelly && j.s > 0.001) {
        const su = 1 + j.s, sv = 1 / Math.sqrt(su), c = Math.cos(j.sa) ** 2, s = 1 - c;
        sx *= su * c + sv * s; sy *= su * s + sv * c;
      }
      const key = this.ox.v.toFixed(2) + ',' + this.oy.v.toFixed(2) + ',' + sx.toFixed(4) + ',' + sy.toFixed(4);
      if (key !== this.last) {
        this.last = key;
        this.el.style.translate = Math.abs(this.ox.v) + Math.abs(this.oy.v) < 0.01 ? this.saved.translate : this.ox.v + 'px ' + this.oy.v + 'px';
        this.el.style.scale = Math.abs(sx - 1) + Math.abs(sy - 1) < 0.0005 ? this.saved.scale : sx + ' ' + sy;
      }
      return j;
    }
    destroy() {
      this.el.removeEventListener('pointerdown', this._down);
      this.el.removeEventListener('pointermove', this._move);
      window.removeEventListener('pointerup', this._up);
      window.removeEventListener('pointercancel', this._up);
      Object.assign(this.el.style, this.saved);
    }
  }

  /* Tab bar: a resting pill under the selected item; press & slide lifts it into a glass droplet. */
  class TabBar {
    constructor(bar, o, engine) {
      this.bar = bar; this.o = o || {}; this.engine = engine;
      const sel = this.o.items;
      this.items = sel ? (typeof sel === 'string' ? Array.from(bar.querySelectorAll(sel)) : Array.from(sel)) : Array.from(bar.children);
      this.sel = clamp(this.o.selected || 0, 0, Math.max(0, this.items.length - 1));
      this.firm = !!this.o.firm;                       // Fusion: Apple-firm motion (no overshoot, no jelly)
      this.x = new Spring(0, 0.3, this.firm ? 1 : 0.72);
      this.lift = new Spring(0, 0.32, this.firm ? 1 : 0.6);
      this.jelly = new Jelly(this.firm ? 0 : 1.1);
      this.saved = { position: bar.style.position, isolation: bar.style.isolation, touchAction: bar.style.touchAction };
      if (getComputedStyle(bar).position === 'static') bar.style.position = 'relative';
      bar.style.isolation = 'isolate';
      bar.style.touchAction = 'none';
      const pill = (this.pill = document.createElement('div'));
      pill.className = 'lg-tab-pill';
      pill.setAttribute('aria-hidden', 'true');
      pill.style.cssText = 'position:absolute;left:0;top:0;z-index:-1;pointer-events:none;border-radius:999px;background:var(--lg-pill,rgba(127,127,127,.16));';
      bar.prepend(pill);
      this.savedItems = this.items.map((it) => it.style.transition);
      this.items.forEach((it, i) => {
        it.classList.toggle('lg-selected', i === this.sel);
        it.style.transition = (it.style.transition ? it.style.transition + ',' : '') + 'scale .35s cubic-bezier(.34,1.56,.64,1)';
      });
      this.pid = null;
      this._down = (e) => this.down(e);
      this._move = (e) => this.move(e);
      this._up = (e) => this.up(e);
      bar.addEventListener('pointerdown', this._down);
      bar.addEventListener('pointermove', this._move);
      window.addEventListener('pointerup', this._up);
      window.addEventListener('pointercancel', this._up);
      this.inited = false;
    }
    geo() {
      const br = this.bar.getBoundingClientRect();
      const cs = this.items.map((it) => { const r = it.getBoundingClientRect(); return { cx: r.left - br.left + r.width / 2, w: r.width }; });
      return { br, cs };
    }
    nearest(x) {
      const { cs } = this.geo();
      let bi = 0, bd = Infinity;
      cs.forEach((c, i) => { const d = Math.abs(c.cx - x); if (d < bd) { bd = d; bi = i; } });
      return bi;
    }
    down(e) {
      if (e.button) return;
      this.pid = e.pointerId;
      try { this.bar.setPointerCapture(e.pointerId); } catch (err) { /* synthetic */ }
      const br = this.bar.getBoundingClientRect();
      this.lift.t = 1;
      this.x.t = this.clampX(e.clientX - br.left);
      if (this.engine.glow) this.engine.glow(e, true, 1);
    }
    move(e) {
      if (e.pointerId !== this.pid) return;
      const br = this.bar.getBoundingClientRect();
      this.x.t = this.clampX(e.clientX - br.left);
      if (this.engine.glow) this.engine.glow(e, undefined, 1);
    }
    up(e) {
      if (e.pointerId !== this.pid) return;
      this.pid = null;
      this.select(this.nearest(this.x.t));
      this.lift.t = 0;
      if (this.engine.glow) this.engine.glow(e, false, 1);
    }
    clampX(x) {
      const { cs, br } = this.geo();
      if (!cs.length) return x;
      return clamp(x, cs[0].cx - 8, Math.min(br.width, cs[cs.length - 1].cx + 8));
    }
    select(i, animate = true) {
      i = clamp(i, 0, this.items.length - 1);
      const { cs } = this.geo();
      if (cs[i]) this.x.t = cs[i].cx;
      if (!animate) { this.x.v = this.x.t; this.x.vel = 0; }
      if (i !== this.sel) {
        this.sel = i;
        this.items.forEach((it, k) => it.classList.toggle('lg-selected', k === i));
        if (this.o.onChange) this.o.onChange(i);
        emit(this.bar, 'lg:change', { index: i });
      }
    }
    /** advances springs, positions the resting pill; returns droplet geometry relative to the bar (CSS px) */
    step(dt) {
      if (!this.inited) { this.inited = true; this.select(this.sel, false); }
      if (this.pid === null && this.lift.t === 0) { const g = this.geo(); if (g.cs[this.sel]) this.x.t = g.cs[this.sel].cx; }
      this.x.step(dt); this.lift.step(dt);
      this.jelly.update(this.x.vel, 0, dt);
      const { br, cs } = this.geo();
      const iw = cs.length ? cs[Math.min(this.sel, cs.length - 1)].w : 60;
      const lift = clamp(this.lift.v, 0, 1.25);
      const ph = br.height - 8, pw = Math.max(iw, ph);
      const w = lerp(pw, pw + 18, lift), h = lerp(ph, br.height + 16, lift);
      const pa = 1 - sstep(0, 0.35, lift);
      this.pill.style.width = pw + 'px';
      this.pill.style.height = ph + 'px';
      this.pill.style.translate = (this.x.v - pw / 2) + 'px ' + (br.height - ph) / 2 + 'px';
      this.pill.style.opacity = pa.toFixed(3);
      const under = this.nearest(this.x.v);
      this.items.forEach((it, k) => { const s = lift > 0.3 && k === under ? '1.12' : ''; if (it.style.scale !== s) it.style.scale = s; });
      return { br, x: this.x.v, y: br.height / 2, w, h, lift, jelly: this.jelly.get() };
    }
    get busy() { return this.pid !== null || Math.abs(this.x.vel) > 0.5 || Math.abs(this.x.t - this.x.v) > 0.05 || Math.abs(this.lift.v) > 0.002 || Math.abs(this.lift.vel) > 0.01 || !this.inited; }
    destroy() {
      this.bar.removeEventListener('pointerdown', this._down);
      this.bar.removeEventListener('pointermove', this._move);
      window.removeEventListener('pointerup', this._up);
      window.removeEventListener('pointercancel', this._up);
      this.pill.remove();
      this.items.forEach((it, i) => {
        it.classList.remove('lg-selected');
        it.style.scale = '';
        if (this.savedItems) it.style.transition = this.savedItems[i];
      });
      Object.assign(this.bar.style, this.saved);
    }
  }

  /* ================================================================== *
   * WebGL engine
   * ================================================================== */
  const MAXS = 10;
  class GLEngine {
    constructor(opts) {
      this.kind = 'webgl';
      this.opts = opts;
      this.P = Object.assign({}, DEFAULTS, PRESETS[opts.preset] || {}, cleanParams(applyOpacity(opts.params || {}), 'params'));
      this.auto = opts.preset === 'auto';
      this.items = [];
      this.groupSeq = 100;
      this.bg = null;
      this.time = 0;
      this.visible = true;
      this.glow0 = { x: 0, y: 0, a: new Spring(0, 0.22, 1) };
      this.glow1 = { x: 0, y: 0, a: new Spring(0, 0.22, 1) };
      this.tabbars = [];

      const bgEl = opts.background instanceof Element ? opts.background : (typeof opts.background === 'string' && !/^(https?:|data:|blob:|\/|\.\/|\.\.\/)/.test(opts.background) && !/\.(png|jpe?g|webp|gif|avif|svg)(\?|$)/i.test(opts.background) ? $(opts.background) : null);
      this.bgEl = bgEl;
      this.container = $(opts.container) || (bgEl && bgEl.parentElement) || document.body;
      this._savedContainer = { position: this.container.style.position, isolation: this.container.style.isolation };
      if (getComputedStyle(this.container).position === 'static') this.container.style.position = 'relative';
      // The canvas lives at z-index -1 inside an isolated container: above the container's own
      // background, below all of its content. The original background element is hidden (it is redrawn by the canvas).
      this.container.style.isolation = 'isolate';
      if (bgEl && bgEl !== this.container) { this._savedBgOpacity = bgEl.style.opacity; bgEl.style.opacity = '0'; }

      const cv = (this.canvas = document.createElement('canvas'));
      cv.className = 'lg-canvas';
      cv.setAttribute('aria-hidden', 'true');
      cv.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;z-index:' + (opts.zIndex == null ? -1 : opts.zIndex);
      this.container.prepend(cv);

      const gl = (this.gl = cv.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: 'high-performance' }));
      // Everything above has already mutated the page (stray canvas in the container, container
      // position/isolation, background opacity 0). create() falls back to the DOM engine on a throw,
      // so a failure here must undo that or the background image stays invisible for good.
      try {
        if (!gl) throw new Error('WebGL2 unavailable: getContext("webgl2") returned null');
        this._init();
      } catch (e) {
        cv.remove();
        Object.assign(this.container.style, this._savedContainer);
        if (bgEl && bgEl !== this.container) bgEl.style.opacity = this._savedBgOpacity;
        throw e;
      }
      // A lost context must not keep running the loop against a dead GL object; wait for the
      // browser to hand a fresh one back, then rebuild programs, targets and the background texture.
      this._ctxLost = false;
      this._onLost = (e) => { e.preventDefault(); this._ctxLost = true; };
      this._onRestored = () => {
        this._ctxLost = false;
        try { this._reinit(); } catch (err) { console.error('[liquid-glass] WebGL context restore failed:', err); }
      };
      cv.addEventListener('webglcontextlost', this._onLost, false);
      cv.addEventListener('webglcontextrestored', this._onRestored, false);
      this.setBackground(opts.background);
      this._ro = new ResizeObserver(() => (this._dirtySize = true));
      this._ro.observe(this.container);
      if (bgEl) this._ro.observe(bgEl);
      this._io = new IntersectionObserver((e) => (this.visible = e[0].isIntersecting));
      this._io.observe(cv);
      this._dirtySize = true;
      this._last = performance.now();
      this._loop = this._loop.bind(this);
      this._raf = requestAnimationFrame(this._loop);
    }

    _init() {
      const gl = this.gl;
      // Name the failing stage: a bare info log is unreadable in a console full of them.
      const compile = (type, src, name) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          const log = (gl.getShaderInfoLog(s) || '').trim();
          gl.deleteShader(s);
          throw new Error('[liquid-glass] ' + name + ' shader failed to compile: ' + (log || '(no info log)'));
        }
        return s;
      };
      const prog = (fs, name) => {
        const p = gl.createProgram();
        gl.attachShader(p, compile(gl.VERTEX_SHADER, SH.vert, name + ' vertex'));
        gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs, name + ' fragment'));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          const log = (gl.getProgramInfoLog(p) || '').trim();
          gl.deleteProgram(p);
          throw new Error('[liquid-glass] ' + name + ' program failed to link: ' + (log || '(no info log)'));
        }
        const u = {};
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name); }
        return { p, u: new Proxy(u, { get: (t, k) => (k in t ? t[k] : null) }) };
      };
      this.pScene = prog(SH.scene, 'scene');
      this.pDown = prog(SH.down, 'downsample');
      this.pGlass = prog(SH.glass, 'glass');
      gl.bindVertexArray(gl.createVertexArray());
      this.texBg = this._tex();
      this.lv = [];
      this.U = { g0: new Float32Array(MAXS * 4), g1: new Float32Array(MAXS * 4), g2: new Float32Array(MAXS * 4), m0: new Float32Array(MAXS * 4), m1: new Float32Array(MAXS * 4), m2: new Float32Array(MAXS * 4) };
      this.spec = spectral(this.P);
    }
    /** Rebuild everything after webglcontextrestored: all GL objects died with the old context. */
    _reinit() {
      this.sceneT = null; this.A = null; this.lv = []; this.cw = 0; this.ch = 0;
      this._init();                                   // programs, VAO, placeholder texture, uniform arrays
      if (this.bg) this._upload(this.bg.src);         // a static background is not re-uploaded by render()
      this._dirtySize = true;                         // _resize() reallocates sceneT/A/pyramid at cw/ch = 0
      this._sceneDirty = true; this._sig = null;
      this._last = performance.now();                 // no dt spike from the frames spent without a context
    }
    _tex() {
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));
      return t;
    }
    _target(w, h) {
      const gl = this.gl, tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return { tex, fbo, w, h };
    }
    _upload(src) {
      if (this._destroyed || this._ctxLost) return;
      this._sceneDirty = true;                        // Fusion perf: scene + blur pyramid depend on the texture
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, this.texBg);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); } catch (e) { console.warn('[liquid-glass] background upload failed (cross-origin image needs CORS headers):', e); }
    }

    /** background: <img> | <video> | <canvas> | selector | URL | { colors: [...], angle } | CSS color string */
    setBackground(bg) {
      if (typeof bg === 'string' && (/^(https?:|data:|blob:|\/|\.\/|\.\.\/)/.test(bg) || /\.(png|jpe?g|webp|gif|avif|svg)(\?|$)/i.test(bg))) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => this._setMedia(img, img.naturalWidth, img.naturalHeight, false);
        img.onerror = () => console.warn('[liquid-glass] background image failed to load: ' + bg);
        img.src = bg;
        return;
      }
      if (typeof bg === 'string' && /^(#[0-9a-f]{3,8}$|rgb|hsl)/i.test(bg)) bg = { colors: [bg, bg] };
      if (typeof bg === 'string') {
        const sel = bg;
        bg = $(sel);
        // A selector that matches nothing used to leave the placeholder grey with no explanation.
        if (!bg) { console.warn('[liquid-glass] background selector matched nothing: ' + sel); return; }
      }
      if (!bg) return;
      if (bg.colors) {
        const c = document.createElement('canvas'); c.width = 512; c.height = 512;
        const x = c.getContext('2d');
        const a = ((bg.angle == null ? 135 : bg.angle) * Math.PI) / 180;
        const g = x.createLinearGradient(256 - Math.cos(a) * 362, 256 - Math.sin(a) * 362, 256 + Math.cos(a) * 362, 256 + Math.sin(a) * 362);
        bg.colors.forEach((col, i) => g.addColorStop(i / Math.max(1, bg.colors.length - 1), col));
        x.fillStyle = g; x.fillRect(0, 0, 512, 512);
        this._setMedia(c, 512, 512, false);
        return;
      }
      if (bg instanceof HTMLImageElement) {
        const go = () => this._setMedia(bg, bg.naturalWidth, bg.naturalHeight, false);
        const fail = () => console.warn('[liquid-glass] background <img> is not loaded (cross-origin images need crossorigin="anonymous" + CORS headers): ' + (bg.currentSrc || bg.src));
        if (bg.complete) { if (bg.naturalWidth) go(); else fail(); }
        else { bg.addEventListener('load', go, { once: true }); bg.addEventListener('error', fail, { once: true }); }
      } else if (bg instanceof HTMLVideoElement) {
        const go = () => this._setMedia(bg, bg.videoWidth, bg.videoHeight, true);
        if (bg.readyState >= 2) go();
        else {
          bg.addEventListener('loadeddata', go, { once: true });
          bg.addEventListener('error', () => console.warn('[liquid-glass] background <video> failed to load a frame: ' + (bg.currentSrc || bg.src)), { once: true });
        }
      } else if (bg instanceof HTMLCanvasElement) {
        this._setMedia(bg, bg.width, bg.height, this.opts.liveBackground !== false);
      } else {
        console.warn('[liquid-glass] unsupported background — expected <img>, <video>, <canvas>, a selector, a URL, { colors } or a CSS color:', bg);
      }
    }
    _setMedia(src, w, h, live) {
      if (this._destroyed) return;                    // a late image/video load after destroy()
      this.bg = { src, w: Math.max(1, w), h: Math.max(1, h), live };
      this._upload(src);
      this._buildLum();
    }
    _buildLum() {
      const b = this.bg;
      if (!b) return;
      try {
        const c = this._lumCv || (this._lumCv = document.createElement('canvas'));
        const tw = 96, th = Math.max(1, Math.round((96 * b.h) / b.w));
        c.width = tw; c.height = th;
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(b.src, 0, 0, tw, th);
        const d = x.getImageData(0, 0, tw, th).data;
        const L = new Float32Array(tw * th);
        for (let i = 0, j = 0; i < L.length; i++, j += 4) L[i] = (0.2126 * d[j] + 0.7152 * d[j + 1] + 0.0722 * d[j + 2]) / 255;
        this.lum = { L, w: tw, h: th };
      } catch (e) { this.lum = null; }
    }

    /* layout of the background media inside the canvas (CSS px) */
    _mediaRect() {
      const b = this.bg;
      const cw = this.cssW, ch = this.cssH;
      if (!b) return { x: 0, y: 0, w: cw, h: ch };
      let fit = 'cover', posX = 0.5, posY = 0.5;
      if (this.bgEl && this.bgEl !== this.container) {
        const cs = getComputedStyle(this.bgEl);
        fit = cs.objectFit || 'cover';
        const op = (cs.objectPosition || '50% 50%').split(' ');
        const pp = (v) => (v.includes('%') ? parseFloat(v) / 100 : v === 'left' || v === 'top' ? 0 : v === 'right' || v === 'bottom' ? 1 : 0.5);
        posX = pp(op[0] || '50%'); posY = pp(op[1] || '50%');
        if (this.bgEl instanceof HTMLCanvasElement) fit = 'fill';
      }
      if (fit === 'fill') return { x: 0, y: 0, w: cw, h: ch };
      const s = fit === 'contain' ? Math.min(cw / b.w, ch / b.h) : Math.max(cw / b.w, ch / b.h);
      const w = b.w * s, h = b.h * s;
      return { x: (cw - w) * posX, y: (ch - h) * posY, w, h };
    }

    _resize() {
      const gl = this.gl;
      const cr = this.container.getBoundingClientRect();
      let host = this.bgEl && this.bgEl !== this.container ? this.bgEl : this.container;
      let hr = host.getBoundingClientRect();
      if (hr.width < 2 || hr.height < 2) { host = this.container; hr = cr; } // hidden source (e.g. offscreen canvas)
      const left = hr.left - cr.left + this.container.scrollLeft - this.container.clientLeft;
      const top = hr.top - cr.top + this.container.scrollTop - this.container.clientTop;
      this.cssW = Math.max(1, hr.width);
      this.cssH = Math.max(1, hr.height);
      const dpr = Math.min(window.devicePixelRatio || 1, this.P.maxDpr > 0 ? this.P.maxDpr : DEFAULTS.maxDpr) * (this._qs || 1);
      const cw = Math.max(1, Math.round(this.cssW * dpr)), ch = Math.max(1, Math.round(this.cssH * dpr));
      Object.assign(this.canvas.style, { left: left + 'px', top: top + 'px', width: this.cssW + 'px', height: this.cssH + 'px' });
      if (cw === this.cw && ch === this.ch) return;
      this.cw = cw; this.ch = ch; this.px = cw / this.cssW;
      this._sceneDirty = true; this._sig = null;
      this.canvas.width = cw; this.canvas.height = ch;
      const free = (t) => { if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); } };
      free(this.sceneT); free(this.A); this.lv.forEach(free);
      this.sceneT = this._target(cw, ch);
      this.A = this._target(cw, ch);
      this.lv = [null];
      let w = cw, h = ch;
      for (let k = 1; k <= 6; k++) { w = Math.max(1, Math.ceil(w / 2)); h = Math.max(1, Math.ceil(h / 2)); this.lv.push(this._target(w, h)); }
    }

    add(target, o) {
      const els = $$(target);
      const out = [];
      o = cleanParams(o || {}, 'add() option');
      for (const el of els) {
        if (o.cornerN == null) { const cn = cssCornerN(el); if (cn != null) o = Object.assign({}, o, { cornerN: cn }); }
        // adding the same element twice used to stack two items: two shapes, two Motion instances
        // fighting over style.translate, and the second one saving the already-blanked inline style
        if (this.items.some((i) => i.el === el)) this.remove(el);
        const it = {
          el, o: Object.assign({}, o), press: new Spring(0, 0.3, 0.55), adapt: new Spring(1, 0.5, 1), mat: new Spring(o.hidden ? 0 : 1, 0.34, 0.9), light: true, seen: false,
          group: o.group != null ? o.group : this.groupSeq++,
          saved: { background: el.style.background, backdropFilter: el.style.backdropFilter, webkitBackdropFilter: el.style.webkitBackdropFilter, boxShadow: el.style.boxShadow, position: el.style.position, zIndex: el.style.zIndex },
        };
        el.style.background = 'transparent';
        el.style.backdropFilter = 'none';
        el.style.webkitBackdropFilter = 'none';
        el.style.boxShadow = 'none';
        exposeVars(el, Object.assign({}, this.P, o));
        el.classList.add('lg-glass');
        if ((this.P.interactive && it.o.interactive !== false) || it.o.draggable) {
          this._firmDefaults(it.o);
          it.motion = new Motion(el, it.o, { glow: (e, on) => this.glow(e, on, 0), boundsEl: this.container });
        }
        this.items.push(it);
        out.push(it);
      }
      // groups must be contiguous for the shader's merge loop
      this.items.sort((a, b) => a.group - b.group);
      return out;
    }
    remove(target) {
      const els = $$(target);
      this.items = this.items.filter((it) => {
        if (!els.includes(it.el)) return true;
        Object.assign(it.el.style, it.saved);
        it.el.classList.remove('lg-glass');
        clearTone(it.el); clearVars(it.el);
        it.el.style.opacity = ''; it.el.style.visibility = ''; it.el.style.removeProperty('--lg-m'); it.el.style.removeProperty('--lg-lift');
        if (it.motion) it.motion.destroy();
        return false;
      });
    }
    glow(e, on, layer) {
      const g = layer ? this.glow1 : this.glow0;
      const r = this.canvas.getBoundingClientRect();
      g.x = e.clientX - r.left; g.y = e.clientY - r.top;
      if (on === true) { g.a.t = 1; g.sx = g.x; g.sy = g.y; }
      else if (on === false) g.a.t = 0;
    }
    tabbar(target, o) {
      const bar = $(target);
      if (!bar) return null;
      // one controller per bar: a second tabbar() call used to stack a second pill and a second
      // set of pointer listeners, so every slide selected twice
      const prev = this.tabbars.filter((t) => t.bar === bar);
      if (prev.length) { prev.forEach((t) => t.destroy()); this.tabbars = this.tabbars.filter((t) => t.bar !== bar); }
      if (!this.items.some((i) => i.el === bar)) this.add(bar, Object.assign({ role: 'tabbar', interactive: false }, (o && o.glass) || {}));
      const it = this.items.find((i) => i.el === bar);
      if (it && it.motion) { it.motion.destroy(); it.motion = null; }
      const tb = new TabBar(bar, this.opts.motion === 'liquid' ? o : Object.assign({ firm: true }, o), this);
      tb.item = it;
      this.tabbars.push(tb);
      return tb;
    }
    item(el) { const e = $(el); return this.items.find((i) => i.el === e); }
    /** Materialize in/out: the glass appears by ramping its lensing up (or down), not by fading. */
    show(target, on = true) { const els = $$(target); for (const it of this.items) if (els.includes(it.el)) { it.mat.t = on ? 1 : 0; } this._sig = null; }
    _firmDefaults(o) { firmDefaults.call(this, o); }
    set(params) {
      Object.assign(this.P, cleanParams(applyOpacity(params || {}), 'params'));
      this.spec = spectral(this.P);
      this._dirtySize = true;
    }
    _sampleLum(x, y) {
      if (!this.lum) return null;
      const m = this._mr;
      const u = (x - m.x) / m.w, v = (y - m.y) / m.h;
      if (u < 0 || v < 0 || u > 1 || v > 1) return null;
      return this.lum.L[Math.min(this.lum.h - 1, (v * this.lum.h) | 0) * this.lum.w + Math.min(this.lum.w - 1, (u * this.lum.w) | 0)];
    }
    _analyze(it, x, y, w, h) {
      let s = 0, s2 = 0, n = 0, edge = 0, prev = null;
      for (let iy = -3; iy <= 3; iy++) {
        prev = null;
        for (let ix = -3; ix <= 3; ix++) {
          const v = this._sampleLum(x + (ix / 3.5) * (w / 2), y + (iy / 3.5) * (h / 2));
          if (v === null) continue;
          s += v; s2 += v * v; n++;
          if (prev !== null) edge += Math.abs(v - prev);
          prev = v;
        }
      }
      if (!n) return null;
      const mean = s / n, sd = Math.sqrt(Math.max(0, s2 / n - mean * mean));
      return { brightness: mean, busyness: clamp(sd * 2.2 + (edge / n) * 3, 0, 1) };
    }

    _loop(now) {
      this._raf = requestAnimationFrame(this._loop);
      const dt = Math.min(0.05, Math.max(0.001, (now - this._last) / 1000));
      this._last = now;
      if (this._ctxLost || !this.visible || document.hidden) { this._drew = false; return; }
      try { this._drew = false; this.render(dt); this._errs = 0; this._adaptQuality(now); }
      catch (e) {
        // One bad frame must not silently kill the renderer forever (the old code cancelled the
        // loop and stopped repainting for the rest of the page's life); stop only if it keeps failing.
        this._errs = (this._errs || 0) + 1;
        if (this._errs <= 3) console.error('[liquid-glass] render failed (' + this._errs + '/3):', e);
        if (this._errs >= 3) { cancelAnimationFrame(this._raf); this._raf = 0; }
      }
    }

    /* Fusion perf: keep animation smooth on weak GPUs by lowering the render resolution
       (down to 55 % of the DPR cap) when frames that really drew take longer than ~24 ms. */
    _adaptQuality(now) {
      if (this.opts.adaptiveQuality === false) return;
      if (!this._drew) { this._lastDraw = 0; return; }
      const prev = this._lastDraw; this._lastDraw = now;
      if (!prev) return;
      const ft = now - prev;
      if (ft > 250) return;                           // a pause, not a slow frame
      this._ema = this._ema ? this._ema * 0.9 + ft * 0.1 : ft;
      this._emaN = (this._emaN || 0) + 1;
      if (this._emaN >= 24 && this._ema > 24 && (this._qs || 1) > 0.56) {
        this._qs = Math.max(0.55, (this._qs || 1) * 0.84);
        this._ema = 0; this._emaN = 0; this._dirtySize = true;
      }
    }

    render(dt) {
      const gl = this.gl, P = this.P;
      this._dirtySize = false;
      this._resize(); // cheap when unchanged; keeps the canvas glued to the host while scrolling
      this.time += dt;
      this.glow0.a.step(dt); this.glow1.a.step(dt);
      for (const g of [this.glow0, this.glow1]) {
        if (g.sx === undefined) { g.sx = g.x; g.sy = g.y; }
        const kk = 1 - Math.exp(-dt / 0.05);
        g.sx += (g.x - g.sx) * kk; g.sy += (g.y - g.sy) * kk;
      }
      const k = this.px;
      if (this.bg && this.bg.live) {
        if (!(this.bg.src instanceof HTMLVideoElement) || this.bg.src.readyState >= 2) this._upload(this.bg.src);
        if ((this._lumTick = (this._lumTick || 0) + 1) % 20 === 0) this._buildLum();
      }
      this._mr = this._mediaRect();

      // ---- shapes from element rects ----
      const cr = this.canvas.getBoundingClientRect();
      const shapes = [];
      for (const it of this.items) {
        it.adapt.step(dt); it.mat.step(dt);
        const jl = it.motion ? it.motion.step(dt, false) : null;
        // Materialize (Apple: objects appear by modulating the light bending, not by fading).
        // `lift`: rests as a quiet solid element and turns into glass while touched (slider/switch knobs).
        let m = clamp(it.mat.v, 0, 1.05);
        if (it.o.lift) m = Math.min(m, clamp(it.motion ? it.motion.press.v * 1.15 : 0, 0, 1));
        setMat(it, m);
        if (m < 0.004) continue;
        const r = it.el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        const w = r.width, h = r.height, x = r.left - cr.left + w / 2, y = r.top - cr.top + h / 2;
        if (x + w / 2 < -50 || y + h / 2 < -50 || x - w / 2 > this.cssW + 50 || y - h / 2 > this.cssH + 50) continue;
        const o = it.o;
        let per = {};
        // adaptivity (+ auto tuning)
        const an = this._analyze(it, x, y, w, h);
        if (an) {
          // small elements flip light/dark with the backdrop; big surfaces (sheets, sidebars) keep their look
          if (!(it.seen && Math.min(w, h) > 150)) { if (an.brightness > 0.6) it.light = true; else if (an.brightness < 0.42) it.light = false; }
          it.adapt.t = it.light ? 1 : 0;
          if (!it.seen) { it.adapt.v = it.adapt.t; it.seen = true; }
          setTone(it.el, it.light ? 'light' : 'dark');
          if (this.auto && (!it.rec || (it.recTick = (it.recTick || 0) + 1) % 30 === 0)) {
            it.rec = recommend({ surface: o.surface || 'photo', brightness: an.brightness, busyness: an.busyness, role: o.role || 'auto', size: { w, h }, emphasis: o.emphasis || 'normal' }).params;
          }
        }
        if (this.auto && it.rec) per = it.rec;
        // per-element `tone` (documented option) forces the light/dark adaptation instead of measuring it
        if (o.tone === 'light' || o.tone === 'dark') {
          it.light = o.tone === 'light';
          it.adapt.t = it.light ? 1 : 0;
          it.seen = true;
          setTone(it.el, o.tone);
        }
        const sc = 1;
        // Apple: larger glass looks thicker (deeper shadow, stronger lensing); shadows deepen over busy content
        const sizeK = o.sizeAdapt === false ? 1 : clamp(1 + 0.32 * Math.log2(Math.min(w, h) / 72), 0.85, 1.7);
        const shBusy = an ? 0.8 + 0.4 * clamp(an.busyness, 0, 1) : 1;
        const rad = o.radius != null ? o.radius : parseRadius(it.el, w, h);
        const frost = o.frost != null ? o.frost : per.frost != null ? per.frost : P.frost;
        const bez = o.bezel != null ? o.bezel : per.bezel != null ? per.bezel : 0;
        // thickness is a ratio of the global thickness; a global 0 (documented range starts at 0)
        // used to turn every per-element thickness into Infinity, which poisons the uniforms
        const tBase = Math.max(P.thickness, 1e-3);
        const thick = o.thickness != null ? o.thickness / tBase : per.thickness != null ? per.thickness / tBase : 1;
        shapes.push({
          x, y, w: w * sc, h: h * sc, r: rad * sc, g: it.group, sa: jl ? jl.sa : 0, s: jl ? jl.s : 0,
          tint: o.tint ? [...hexRGB(o.tint), o.tintA == null ? 0.25 : o.tintA] : P.tintA > 0 ? [...hexRGB(P.tint), P.tintA] : [1, 1, 1, 0],
          frost, adapt: it.adapt.v, zoom: o.zoom || per.zoom || P.zoom,
          veil: (o.veil != null ? o.veil : per.veil != null ? per.veil : P.veil) / Math.max(P.veil, 1e-3),
          rim: o.rim != null ? o.rim : per.rimI != null ? per.rimI / Math.max(P.rimI, 1e-3) : 1,
          bezel: bez, thick: thick * sizeK * (0.3 + 0.7 * m), refr: (o.refr != null ? o.refr : per.refr != null ? per.refr : 1) * (0.9 + 0.1 * sizeK) * m,
          sh: (o.shadow != null ? o.shadow : per.shadowA != null ? per.shadowA / Math.max(P.shadowA, 1e-3) : 1) * sizeK * shBusy * m,
          op: it.o.lift ? sstep(0, 0.35, m) : sstep(0, 0.22, m),
        });
      }

      // ---- top layer: tab bar droplets (refract the base glass) ----
      const top = [];
      this.tabbars.forEach((tb, i) => {
        const g = tb.step(dt);
        if (g.lift < 0.004) return;
        const bx = g.br.left - cr.left, by = g.br.top - cr.top;
        const adapt = tb.item ? tb.item.adapt.v : 0.5;
        top.push({ x: bx + g.x, y: by + g.y, w: g.w, h: g.h, r: g.h / 2, g: 900 + i, sa: g.jelly.sa, s: g.jelly.s, op: sstep(0, 0.3, g.lift),
          tint: [1, 1, 1, 0], frost: 0, adapt, zoom: 1 + 0.12 * clamp(g.lift, 0, 1.2), veil: 0.3, rim: 1, bezel: 0, thick: 1, refr: 1, sh: 0.6 });
      });

      // ---- Fusion perf: draw only when something changed ----
      // The canvas is opaque and keeps its last frame, so an unchanged frame needs no GL work at all.
      // While shapes move over a static backdrop, scene + blur pyramid (passes 1-2) are reused.
      const q3 = (v) => Math.round(v * 1000);
      const mr = this._mr;
      const mrKey = q3(mr.x) + '|' + q3(mr.y) + '|' + q3(mr.w) + '|' + q3(mr.h);
      if (mrKey !== this._mrKey) { this._mrKey = mrKey; this._sceneDirty = true; }
      const sigOf = (a) => { let t = ''; for (const o of a) t += q3(o.x) + ',' + q3(o.y) + ',' + q3(o.w) + ',' + q3(o.h) + ',' + q3(o.r) + ',' + o.g + ',' + q3(o.sa || 0) + ',' + q3(o.s || 0) + ',' + q3(o.frost) + ',' + q3(o.adapt) + ',' + q3(o.zoom) + ',' + q3(o.veil) + ',' + q3(o.rim) + ',' + q3(o.bezel) + ',' + q3(o.thick) + ',' + q3(o.refr) + ',' + q3(o.sh) + ',' + q3(o.op == null ? 1 : o.op) + ',' + o.tint.map(q3).join(',') + ';'; return t; };
      const sig = sigOf(shapes) + '#' + sigOf(top) + '#' + JSON.stringify(P) + '#' + this.cw + 'x' + this.ch + '#' +
        q3(this.glow0.sx) + ',' + q3(this.glow0.sy) + ',' + q3(this.glow0.a.v) + ',' + q3(this.glow1.sx) + ',' + q3(this.glow1.sy) + ',' + q3(this.glow1.a.v);
      const live = !!(this.bg && this.bg.live);
      if (!live && !this._sceneDirty && sig === this._sig) return;
      this._sig = sig; this._drew = true;
      const needScene = live || this._sceneDirty;
      this._sceneDirty = false;
      // ---- 1. scene ----
      let u = this.pScene.u;
      if (needScene) {
      gl.useProgram(this.pScene.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneT.fbo);
      gl.viewport(0, 0, this.cw, this.ch);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texBg);
      gl.uniform1i(u.u_tex, 0);
      gl.uniform2f(u.u_res, this.cw, this.ch);
      gl.uniform1i(u.u_mode, 2);
      gl.uniform4f(u.u_img, this._mr.x * k, this._mr.y * k, this._mr.w * k, this._mr.h * k);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      // ---- 2. pyramid ----
      u = this.pDown.u;
      if (needScene) {
      gl.useProgram(this.pDown.p);
      gl.uniform1i(u.u_src, 0);
      for (let i = 1; i <= 6; i++) {
        const src = i === 1 ? this.sceneT : this.lv[i - 1], dst = this.lv[i];
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.w, dst.h);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        gl.uniform2f(u.u_texel, 1 / src.w, 1 / src.h);
        gl.uniform2f(u.u_dst, dst.w, dst.h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      }
      // ---- 3. glass → screen ----
      // Heavy glass shader only inside tight boxes; everything else is a plain blit of the scene.
      const rects = top.length || P.debugFull ? null : glassRects(shapes, k, P, this.cw, this.ch);
      if (rects) {
        const us = this.pScene.u;
        gl.useProgram(this.pScene.p);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, this.cw, this.ch);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.texBg);
        gl.uniform1i(us.u_tex, 0); gl.uniform2f(us.u_res, this.cw, this.ch); gl.uniform1i(us.u_mode, 2);
        gl.uniform4f(us.u_img, this._mr.x * k, this._mr.y * k, this._mr.w * k, this._mr.h * k);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      u = this.pGlass.u;
      gl.useProgram(this.pGlass.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.cw, this.ch);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.sceneT.tex);
      for (let i = 1; i <= 6; i++) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, this.lv[i].tex); }
      ['u_bg0', 'u_bg1', 'u_bg2', 'u_bg3', 'u_bg4', 'u_bg5', 'u_bg6'].forEach((n, i) => gl.uniform1i(u[n], i));
      ['u_sp0', 'u_sp1', 'u_sp2', 'u_sp3', 'u_sp4', 'u_sp5'].forEach((n) => gl.uniform1i(u[n], 1));
      const a = ((P.lightAngle * Math.PI) / 180);
      gl.uniform2f(u.u_res, this.cw, this.ch);
      gl.uniform1i(u.u_pass, 1);
      gl.uniform1f(u.u_px, k);
      gl.uniform1f(u.u_lodBias, 0.25);
      gl.uniform1f(u.u_ior, P.ior); gl.uniform1f(u.u_disp, P.disp);
      gl.uniform1i(u.u_dispN, this.spec.N); gl.uniform4fv(u.u_dw, this.spec.dw);
      gl.uniform1f(u.u_thick, P.thickness * k); gl.uniform1f(u.u_bezel, P.bezel * k); gl.uniform1f(u.u_base, P.base * k);
      gl.uniform1f(u.u_refr, P.refr); gl.uniform1i(u.u_profile, P.profile);
      gl.uniform1f(u.u_mergeK, P.mergeK * k);
      gl.uniform1f(u.u_margin, (Math.max(P.mergeK, P.shadowR * 1.2 + Math.abs(P.shadowY), 8) + 6) * k);
      gl.uniform2f(u.u_L, Math.cos(a), Math.sin(a));
      gl.uniform1f(u.u_rimI, P.rimI); gl.uniform1f(u.u_rimW, P.rimW * k); gl.uniform1f(u.u_rimFar, P.rimFar);
      gl.uniform1f(u.u_glareI, P.glareI); gl.uniform1f(u.u_glareR, P.glareR * k); gl.uniform1f(u.u_glareConv, P.glareConv); gl.uniform1f(u.u_glareFar, P.glareFar);
      gl.uniform1f(u.u_fresnel, P.fresnel);
      gl.uniform1f(u.u_contact, P.contact);
      gl.uniform1f(u.u_noInvert, P.noInvert ? 1 : 0);
      gl.uniform1f(u.u_shA, P.shadowA); gl.uniform1f(u.u_shR, P.shadowR * k); gl.uniform2f(u.u_shOff, 0, P.shadowY * k);
      gl.uniform1f(u.u_sat, P.sat); gl.uniform1f(u.u_bright, P.bright); gl.uniform1f(u.u_veil, P.veil); gl.uniform1f(u.u_adaptI, P.adapt);
      gl.uniform4f(u.u_glow, this.glow0.sx * k, this.glow0.sy * k, 70 * k, clamp(this.glow0.a.v, 0, 1.2) * 0.8);
      gl.uniform1i(u.u_debug, 0); gl.uniform1i(u.u_lazy, 0);
      gl.uniform1i(u.u_nf, 0); gl.uniform1i(u.u_nsp, 0);
      this._uploadShapes(u, shapes);
      if (top.length) gl.bindFramebuffer(gl.FRAMEBUFFER, this.A.fbo);
      if (rects) {
        gl.enable(gl.SCISSOR_TEST);
        for (const r of rects) { gl.scissor(r[0], this.ch - r[3], r[2] - r[0], r[3] - r[1]); gl.drawArrays(gl.TRIANGLES, 0, 3); }
        gl.disable(gl.SCISSOR_TEST);
      } else gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (top.length) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.A.tex);
        gl.uniform1f(u.u_shR, P.shadowR * 0.45 * k); gl.uniform2f(u.u_shOff, 0, P.shadowY * 0.4 * k);
        gl.uniform4f(u.u_glow, this.glow1.sx * k, this.glow1.sy * k, 60 * k, clamp(this.glow1.a.v, 0, 1.2) * 0.35);
        this._uploadShapes(u, top);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
    _uploadShapes(u, arr) {
      const gl = this.gl, k = this.px, U = this.U, P = this.P;
      const n = Math.min(arr.length, MAXS);
      // Silent truncation used to drop the tail of the array (and with it a merge group) without a word.
      if (arr.length > MAXS && !this._warnedMax) { this._warnedMax = true; console.warn('[liquid-glass] ' + arr.length + ' glass shapes, only the first ' + MAXS + ' are drawn (MAXS); later elements stay unrendered'); }
      for (let i = 0; i < n; i++) {
        const s = arr[i];
        const hw = (s.w / 2) * k, hh = (s.h / 2) * k, minHalf = Math.min(hw, hh);
        const r = Math.min(s.r * k, minHalf);
        let R = r * 1.528, cn = P.cornerN;
        if (R > minHalf) { cn = lerp(P.cornerN, 2, clamp((R - minHalf) / (minHalf * 0.528 + 1e-6), 0, 1)); R = minHalf; }
        U.g0.set([s.x * k, s.y * k, hw, hh], i * 4);
        U.g1.set([R, cn, s.sa || 0, s.s || 0], i * 4);
        U.g2.set([s.g, s.op == null ? 1 : s.op, s.sh, s.refr], i * 4);
        U.m0.set(s.tint, i * 4);
        U.m1.set([s.frost * k, 0, s.adapt, s.zoom], i * 4);
        U.m2.set([s.veil, s.rim, s.bezel * k, s.thick], i * 4);
      }
      gl.uniform1i(u.u_n, n);
      gl.uniform4fv(u.u_g0, U.g0); gl.uniform4fv(u.u_g1, U.g1); gl.uniform4fv(u.u_g2, U.g2);
      gl.uniform4fv(u.u_m0, U.m0); gl.uniform4fv(u.u_m1, U.m1); gl.uniform4fv(u.u_m2, U.m2);
    }
    destroy() {
      if (this._destroyed) return;                    // double destroy() used to loseContext twice
      this._destroyed = true;
      cancelAnimationFrame(this._raf);
      this._raf = 0;
      this.canvas.removeEventListener('webglcontextlost', this._onLost, false);
      this.canvas.removeEventListener('webglcontextrestored', this._onRestored, false);
      this._ro.disconnect(); this._io.disconnect();
      this.tabbars.forEach((t) => t.destroy());
      this.tabbars = [];
      this.remove(this.items.map((i) => i.el));
      this.canvas.remove();
      Object.assign(this.container.style, this._savedContainer);
      if (this.bgEl && this._savedBgOpacity !== undefined) this.bgEl.style.opacity = this._savedBgOpacity;
      // release the context itself: browsers cap live WebGL contexts (~16) and destroy()/create()
      // cycles (auto-tune examples do this on every slider move) must not exhaust them
      const ext = this.gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    }
  }

  /* ================================================================== *
   * DOM engine — SVG backdrop-filter with physically computed maps
   * ================================================================== */
  const isChromium = (() => {
    if (typeof navigator === 'undefined') return false;
    const b = navigator.userAgentData && navigator.userAgentData.brands;
    if (b) return b.some((x) => /Chromium|Google Chrome|Microsoft Edge|Opera/.test(x.brand));
    return /Chrome\/|Edg\//.test(navigator.userAgent) && !/Firefox|FxiOS|CriOS/.test(navigator.userAgent) && !!window.chrome;
  })();

  function profH(x, profile) {
    x = clamp(x, 0, 1);
    const cv = Math.pow(Math.max(1 - Math.pow(1 - x, 4), 0), 0.25);
    if (profile === 1) return Math.sqrt(Math.max(1 - (1 - x) * (1 - x), 0));
    if (profile === 2) { const s = x * x * x * (x * (x * 6 - 15) + 10); return cv * (1 - 0.32 * s); }
    return cv;
  }
  function makeSdf(w, h, r, cornerN) {
    const hw = w / 2, hh = h / 2, minHalf = Math.min(hw, hh);
    const rr = Math.min(r, minHalf);
    let R = rr * 1.528, n = cornerN;
    if (R > minHalf) { n = lerp(cornerN, 2, clamp((R - minHalf) / (minHalf * 0.528 + 1e-6), 0, 1)); R = minHalf; }
    return (x, y) => {
      const dx = Math.abs(x) - hw + R, dy = Math.abs(y) - hh + R;
      const mx = Math.max(dx, 0), my = Math.max(dy, 0);
      let c;
      if (mx > 0 && my > 0) {
        if (n < 2.02) c = Math.hypot(mx, my);
        else { const m = Math.max(mx, my); c = m * Math.pow(Math.pow(mx / m, n) + Math.pow(my / m, n), 1 / n); }
      } else c = Math.max(mx, my);
      return c + Math.min(Math.max(dx, dy), 0) - R;
    };
  }
  /** Bakes displacement + specular maps for an element of size w×h with the same physics as the shader. */
  /* Fusion: optional Rust/WASM baker (rust/ → dist/liquid_glass_core.wasm). Same physics, byte-identical output,
     several times faster. Installed by LiquidGlass.useWasm(); the pure-JS path below stays as the fallback. */
  let wasmBaker = null;
  const MAP_KEYS = ['ior', 'thickness', 'bezel', 'base', 'refr', 'profile', 'cornerN', 'lightAngle', 'shadowR', 'glareR', 'rimW', 'rimI', 'rimFar', 'glareConv', 'glareFar', 'glareI', 'fresnel', 'contact', 'shadowA', 'noInvert'];
  function encodeMaps(W, H, dispRGBA, spec, shade, scale) {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.putImageData(new ImageData(dispRGBA, W, H), 0, 0);
    const dispURL = cv.toDataURL();
    ctx.putImageData(new ImageData(spec, W, H), 0, 0);
    const specURL = cv.toDataURL();
    ctx.putImageData(new ImageData(shade, W, H), 0, 0);
    const shadeURL = cv.toDataURL();
    return { W, H, dispURL, specURL, shadeURL, scale };
  }
  function bakeMaps(w, h, r, P) {
    if (wasmBaker) {
      try {
        const v = new Float32Array(MAP_KEYS.length);
        for (let i = 0; i < MAP_KEYS.length; i++) v[i] = +P[MAP_KEYS[i]] || 0;
        const o = wasmBaker(w, h, r, v);
        if (o) return encodeMaps(o.W, o.H, o.disp, o.spec, o.shade, o.scale);
      } catch (e) { wasmBaker = null; if (typeof console !== 'undefined') console.warn('[liquid-glass] WASM baker disabled:', e); }
    }
    const W = Math.max(2, Math.round(w)), H = Math.max(2, Math.round(h));
    const sdf = makeSdf(W, H, r, P.cornerN);
    const minHalf = Math.min(W, H) / 2;
    const bw = clamp(P.bezel, 1, minHalf * 0.98);
    const T = P.thickness * (bw / Math.max(P.bezel, 1));
    const a = (P.lightAngle * Math.PI) / 180, Lx = Math.cos(a), Ly = Math.sin(a);
    const eta = 1 / Math.max(P.ior, 1);
    const dx = new Float32Array(W * H), dy = new Float32Array(W * H);
    const spec = new Uint8ClampedArray(W * H * 4);
    const shade = new Uint8ClampedArray(W * H * 4);
    const sband = Math.max(P.shadowR * 0.5, 2);
    let maxD = 0.5;
    const band = Math.max(bw, P.glareR * 3, P.rimW * 2) + 2;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const px = x + 0.5 - W / 2, py = y + 0.5 - H / 2;
        const d = sdf(px, py);
        if (d > 0) continue;
        const dIn = -d;
        if (dIn > band) continue;
        let gx = sdf(px + 0.5, py) - sdf(px - 0.5, py), gy = sdf(px, py + 0.5) - sdf(px, py - 0.5);
        const gl = Math.hypot(gx, gy) || 1; gx /= gl; gy /= gl;
        const xx = dIn / bw;
        let hgt = 1, slope = 0;
        if (xx < 1) {
          const xc = Math.max(xx, 0.002), e = 0.002, xa = Math.max(xc - e, 0), xb = Math.min(xc + e, 1);
          hgt = profH(xc, P.profile);
          slope = ((profH(xb, P.profile) - profH(xa, P.profile)) / (xb - xa)) * (T / bw);
        }
        // N = normalize(n2*slope, 1); refract I=(0,0,-1)
        let nx = gx * slope, ny = gy * slope, nz = 1;
        const nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
        const cosi = nz; // -dot(N,I)
        const k2 = 1 - eta * eta * (1 - cosi * cosi);
        const c = eta * cosi - Math.sqrt(Math.max(k2, 0));
        const rx = c * nx, ry = c * ny, rz = -eta + c * nz;
        const depth = hgt * T + P.base;
        let ox = (rx / Math.max(-rz, 0.06)) * depth * P.refr, oy = (ry / Math.max(-rz, 0.06)) * depth * P.refr;
        const dl = Math.hypot(ox, oy), lim = Math.max(minHalf - dIn, 0) * 0.9 + 0.5;
        if (P.noInvert && dl > lim) { ox *= lim / dl; oy *= lim / dl; } // optional: no rod-like inversion
        const i = y * W + x;
        dx[i] = ox; dy[i] = oy;
        maxD = Math.max(maxD, Math.abs(ox), Math.abs(oy));
        // specular: rim line + glare + fresnel
        const ndl = gx * Lx + gy * Ly;
        const rimM = 1 - sstep(P.rimW * 0.3, P.rimW, dIn);
        const rimA = lerp(0.25, 1, Math.pow(Math.abs(ndl), 1.6)) * (ndl >= 0 ? 1 : P.rimFar);
        const ang = Math.pow(Math.max(ndl, 0), P.glareConv) + P.glareFar * Math.pow(Math.max(-ndl, 0), P.glareConv);
        const geo = Math.exp(-dIn / Math.max(P.glareR, 0.5));
        const F = Math.pow(1 - clamp(nz, 0, 1), 5);
        const al = clamp(rimM * rimA * P.rimI + ang * geo * P.glareI * 0.5 + F * P.fresnel * 0.5, 0, 1);
        spec[i * 4] = spec[i * 4 + 1] = spec[i * 4 + 2] = 255;
        spec[i * 4 + 3] = al * 255;
        // contact shade: the shadow under the glass, refracted into the rim
        shade[i * 4 + 3] = clamp(Math.exp(-(dIn + Math.hypot(ox, oy)) / sband) * P.contact * 0.28 * P.shadowA / 0.22, 0, 0.6) * 255;
      }
    }
    const dispRGBA = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      dispRGBA[i * 4] = 128 + (dx[i] / maxD) * 127;
      dispRGBA[i * 4 + 1] = 128 + (dy[i] / maxD) * 127;
      dispRGBA[i * 4 + 2] = 128;
      dispRGBA[i * 4 + 3] = 255;
    }
    return encodeMaps(W, H, dispRGBA, spec, shade, (maxD * 2 * 255) / 254);
  }

  let svgHost = null, filterSeq = 0;
  const SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs, parent) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  class DOMEngine {
    constructor(opts) {
      this.kind = isChromium ? 'dom' : 'dom-fallback';
      this.opts = opts;
      this.P = Object.assign({}, DEFAULTS, PRESETS[opts.preset] || {}, cleanParams(applyOpacity(opts.params || {}), 'params'));
      this.items = [];
      if (!svgHost) {
        svgHost = svgEl('svg', { width: '0', height: '0', 'aria-hidden': 'true', style: 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none' });
        document.body.appendChild(svgHost);
        svgEl('defs', {}, svgHost);
      }
      this._ro = new ResizeObserver((entries) => entries.forEach((e) => { const it = this.items.find((i) => i.el === e.target); if (it) this._schedule(it); }));
      this.tabbars = [];
      this._last = performance.now();
      this._tick = (now) => {
        this._raf = requestAnimationFrame(this._tick);
        const dt = Math.min(0.05, Math.max(0.001, (now - this._last) / 1000));
        this._last = now;
        for (const it of this.items) if (it.motion && it.motion.busy) it.motion.step(dt, true);
        for (const tb of this.tabbars) if (tb.busy) this._stepTab(tb, dt);
      };
      this._raf = requestAnimationFrame(this._tick);
    }
    _schedule(it) { clearTimeout(it.timer); it.timer = setTimeout(() => this._apply(it), 40); }
    add(target, o) {
      const out = [];
      o = cleanParams(o || {}, 'add() option');
      for (const el of $$(target)) {
        if (o.cornerN == null) { const cn = cssCornerN(el); if (cn != null) o = Object.assign({}, o, { cornerN: cn }); }
        // re-adding must not stack items (double Motion, and `saved` capturing the glassed style)
        if (this.items.some((i) => i.el === el)) this.remove(el);
        const it = { el, o: Object.assign({}, o), id: 'lg-f' + ++filterSeq, saved: { backdropFilter: el.style.backdropFilter, webkitBackdropFilter: el.style.webkitBackdropFilter, background: el.style.background, boxShadow: el.style.boxShadow, transition: el.style.transition, transform: el.style.transform } };
        el.classList.add('lg-glass');
        if ((this.P.interactive && it.o.interactive !== false) || it.o.draggable) {
          this._firmDefaults(it.o);
          it.motion = new Motion(el, it.o, { boundsEl: el.offsetParent || el.parentElement });
        }
        this.items.push(it);
        this._ro.observe(el);
        this._apply(it);
        out.push(it);
      }
      return out;
    }
    _params(it) {
      const br = it.el.getBoundingClientRect();
      // layout size (unaffected by the press / jelly transforms, so maps are not re-baked while animating)
      const r = { width: it.el.offsetWidth || br.width, height: it.el.offsetHeight || br.height };
      const o = it.o;
      let P = Object.assign({}, this.P);
      if (this.opts.preset === 'auto' || o.role || o.surface) {
        const tone0 = o.tone || pageTone(it.el);
        const rec = recommend({ surface: o.surface || 'text', brightness: tone0 === 'light' ? 0.85 : 0.15, busyness: o.busyness == null ? 0.6 : o.busyness, role: o.role || 'auto', size: { w: r.width, h: r.height }, emphasis: o.emphasis || 'normal' });
        if (this.opts.preset === 'auto') Object.assign(P, rec.params);
      }
      for (const k in o) if (k in DEFAULTS) P[k] = o[k];
      return { P, w: r.width, h: r.height };
    }
    _apply(it) {
      if (this._destroyed) return;
      const el = it.el;
      const { P, w, h } = this._params(it);
      if (w < 2 || h < 2) return;
      /* Fusion fix: feDisplacementMap point-samples. On small elements a bezel wider than ~80% of the
         half-height, or strong dispersion with no frost, folds the map and shreds the text behind it
         (the 'prism' preset on a 52px pill). Keep the SVG path inside what it can draw cleanly. */
      { const half = Math.min(w, h) / 2, cap = Math.max(4, half * 0.8);
        if (P.bezel > cap) { P.thickness *= cap / P.bezel; P.bezel = cap; }
        P.disp = Math.min(P.disp, 0.22);
        if (half < 40) { P.refr = Math.min(P.refr, 1.2); P.ior = Math.min(P.ior, 1.5); P.disp = Math.min(P.disp, 0.08); }
        if (P.frost < 0.6) P.frost = 0.6; }
      const tone = it.o.tone || pageTone(el);
      setTone(el, tone);
      exposeVars(el, P);
      const veil = tone === 'light' ? `rgba(255,255,255,${P.veil * 1.2})` : `rgba(0,0,0,${P.veil * 1.4})`;
      const tint = P.tintA > 0 ? (() => { const c = hexRGB(P.tint).map((v) => Math.round(v * 255)); return `rgba(${c[0]},${c[1]},${c[2]},${P.tintA * 0.6})`; })() : null;
      el.style.background = tint ? `linear-gradient(${tint},${tint}), ${veil}` : veil;
      el.style.boxShadow = `0 ${P.shadowY}px ${P.shadowR}px rgba(0,0,0,${P.shadowA}), 0 0 0 0.5px rgba(0,0,0,${P.shadowA * 0.35})`;
      if (!isChromium) {
        const f = `blur(${Math.max(P.frost, 2)}px) saturate(${P.sat}) brightness(${P.bright})`;
        el.style.backdropFilter = f;
        el.style.webkitBackdropFilter = f;
        const shine = (tone === 'light' ? 0.3 : 0.13) * (P.rimI / 0.8) * 2.2;
        const la = (P.lightAngle * Math.PI) / 180, lx = -Math.cos(la), ly = -Math.sin(la);
        const ox = (Math.sign(lx) * 1.22).toFixed(2), oy = (Math.sign(ly) * 1.22).toFixed(2);
        el.style.boxShadow += `, inset ${ox}px ${oy}px 0 -0.25px rgba(255,255,255,${clamp(shine, 0, 0.9).toFixed(3)})`
          + `, inset ${-ox}px ${-oy}px 0 -0.25px rgba(255,255,255,${clamp(shine * P.rimFar * 0.75, 0, 0.6).toFixed(3)})`
          + `, inset 0 0 0 0.5px rgba(255,255,255,${tone === 'light' ? 0.22 : 0.1})`
          + `, inset 0 0 ${Math.round(Math.max(P.bezel * 0.35, 4))}px rgba(255,255,255,${(0.06 * P.glareI).toFixed(3)})`;
        return;
      }
      const r = it.o.radius != null ? it.o.radius : parseRadius(el, w, h);
      // every parameter bakeMaps() reads must be in here, or lg.set() leaves the maps stale
      const key = [Math.round(w), Math.round(h), Math.round(r), P.ior, P.thickness, P.bezel, P.base, P.refr, P.profile, P.lightAngle, P.rimI, P.rimW, P.rimFar, P.glareI, P.glareR, P.glareConv, P.glareFar, P.cornerN, P.fresnel, P.contact, P.shadowR, P.shadowA, P.noInvert].join('|');
      if (it.key !== key) {
        it.key = key;
        it.maps = bakeMaps(w, h, r, P);
      }
      const m = it.maps;
      if (it.filter) it.filter.remove();
      const defs = svgHost.firstChild;
      const f = (it.filter = svgEl('filter', { id: it.id, x: '0', y: '0', width: m.W, height: m.H, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' }, defs));
      let src = 'SourceGraphic';
      if (P.frost > 0.3) { svgEl('feGaussianBlur', { in: src, stdDeviation: P.frost, edgeMode: 'duplicate', result: 'blur' }, f); src = 'blur'; }
      svgEl('feImage', { href: m.dispURL, x: 0, y: 0, width: m.W, height: m.H, preserveAspectRatio: 'none', result: 'map' }, f);
      const dispOn = P.disp > 0.001 && P.dispN > 1;
      const chan = (sc, sel, res) => svgEl('feDisplacementMap', { in: src, in2: 'map', scale: sc, xChannelSelector: 'R', yChannelSelector: 'G', result: res }, f);
      if (dispOn) {
        chan(m.scale * (1 - P.disp), 'R', 'dr');
        chan(m.scale, 'G', 'dg');
        chan(m.scale * (1 + P.disp), 'B', 'db');
        svgEl('feColorMatrix', { in: 'dr', type: 'matrix', values: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', result: 'r' }, f);
        svgEl('feColorMatrix', { in: 'dg', type: 'matrix', values: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', result: 'g' }, f);
        svgEl('feColorMatrix', { in: 'db', type: 'matrix', values: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', result: 'b' }, f);
        svgEl('feBlend', { in: 'r', in2: 'g', mode: 'screen', result: 'rg' }, f);
        svgEl('feBlend', { in: 'rg', in2: 'b', mode: 'screen', result: 'refr' }, f);
      } else chan(m.scale, 'G', 'refr');
      svgEl('feColorMatrix', { in: 'refr', type: 'saturate', values: P.sat, result: 'sat' }, f);
      const ct = svgEl('feComponentTransfer', { in: 'sat', result: 'lit' }, f);
      ['feFuncR', 'feFuncG', 'feFuncB'].forEach((fn) => svgEl(fn, { type: 'linear', slope: P.bright }, ct));
      svgEl('feImage', { href: m.shadeURL, x: 0, y: 0, width: m.W, height: m.H, preserveAspectRatio: 'none', result: 'shade' }, f);
      svgEl('feComposite', { in: 'shade', in2: 'lit', operator: 'over', result: 'shaded' }, f);
      svgEl('feImage', { href: m.specURL, x: 0, y: 0, width: m.W, height: m.H, preserveAspectRatio: 'none', result: 'spec' }, f);
      svgEl('feComposite', { in: 'spec', in2: 'shaded', operator: 'over' }, f);
      el.style.backdropFilter = `url(#${it.id})`;
      el.style.webkitBackdropFilter = `url(#${it.id})`;
    }
    show(target, on = true) { for (const el of $$(target)) { el.style.transition = 'opacity .25s'; el.style.opacity = on ? '' : '0'; el.style.pointerEvents = on ? '' : 'none'; } }
    _firmDefaults(o) { firmDefaults.call(this, o); }
    set(params) { Object.assign(this.P, cleanParams(applyOpacity(params || {}), 'params')); this.items.forEach((it) => this._apply(it)); }
    item(el) { const e = $(el); return this.items.find((i) => i.el === e); }
    tabbar(target, o) {
      const bar = $(target);
      if (!bar) return null;
      // one controller per bar: a second tabbar() call would stack a second pill + droplet and
      // double every lg:change emission
      const prev = this.tabbars.filter((t) => t.bar === bar);
      if (prev.length) {
        prev.forEach((t) => { t.destroy(); if (t.drop) { this.remove(t.drop); t.drop.remove(); } });
        this.tabbars = this.tabbars.filter((t) => t.bar !== bar);
      }
      if (!this.items.some((i) => i.el === bar)) this.add(bar, Object.assign({ role: 'tabbar', interactive: false }, (o && o.glass) || {}));
      const it = this.items.find((i) => i.el === bar);
      if (it && it.motion) { it.motion.destroy(); it.motion = null; }
      const tb = new TabBar(bar, this.opts.motion === 'liquid' ? o : Object.assign({ firm: true }, o), this);
      // the droplet: a glass element above the items, so it magnifies the icons beneath it
      const drop = (tb.drop = document.createElement('div'));
      drop.className = 'lg-tab-drop';
      drop.setAttribute('aria-hidden', 'true');
      drop.style.cssText = 'position:absolute;left:0;top:0;z-index:2;pointer-events:none;border-radius:999px;opacity:0;';
      bar.appendChild(drop);
      tb.dropSize = null;
      this.tabbars.push(tb);
      return tb;
    }
    _stepTab(tb, dt) {
      const g = tb.step(dt);
      const pw = g.w - 18 * clamp(tb.lift.v, 0, 1.25), ph = g.br.height - 8;
      const W = Math.round(Math.max(pw, ph) + 18), H = Math.round(g.br.height + 16);
      if (!tb.dropSize || tb.dropSize[0] !== W || tb.dropSize[1] !== H) {
        tb.dropSize = [W, H];
        tb.drop.style.width = W + 'px';
        tb.drop.style.height = H + 'px';
        const ex = this.items.find((i) => i.el === tb.drop);
        if (ex) this._apply(ex);
        else this.add(tb.drop, { interactive: false, frost: 0, veil: 0.01, shadowA: 0.12, shadowR: 14, shadowY: 4, radius: H / 2, tone: tb.bar.dataset.lgTone || pageTone(tb.bar) });
      }
      const su = g.w / W, sv = g.h / H;
      const j = g.jelly;
      const st = 1 + j.s, sq = 1 / Math.sqrt(st);
      tb.drop.style.translate = (g.x - W / 2) + 'px ' + (g.y - H / 2) + 'px';
      tb.drop.style.scale = (su * st) + ' ' + (sv * sq);
      tb.drop.style.opacity = sstep(0, 0.3, g.lift).toFixed(3);
    }
    remove(target) {
      const els = $$(target);
      this.items = this.items.filter((it) => {
        if (!els.includes(it.el)) return true;
        clearTimeout(it.timer);              // a pending _schedule() would re-glass the element after removal
        this._ro.unobserve(it.el);
        if (it.filter) it.filter.remove();
        Object.assign(it.el.style, it.saved);
        it.el.classList.remove('lg-glass');
        clearTone(it.el); clearVars(it.el);
        it.el.style.opacity = ''; it.el.style.visibility = ''; it.el.style.removeProperty('--lg-m'); it.el.style.removeProperty('--lg-lift');
        if (it.motion) it.motion.destroy();
        return false;
      });
    }
    destroy() {
      if (this._destroyed) return;
      this._destroyed = true;
      cancelAnimationFrame(this._raf);
      this._raf = 0;
      this.tabbars.forEach((t) => { t.destroy(); t.drop.remove(); });
      this.tabbars = [];
      this.remove(this.items.map((i) => i.el));
      this._ro.disconnect();
    }
  }

  /* ================================================================== *
   * Public API
   * ================================================================== */
  const A11Y_CONTRAST = { veil: 0.55, frost: 14, disp: 0, rimI: 1, contact: 2 };
  function create(opts) {
    opts = opts || {};
    const original = opts;
    const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-transparency: reduce)').matches;
    if (reduce && opts.respectReducedTransparency !== false) {
      opts = Object.assign({}, opts, { params: Object.assign({}, opts.params, { frost: 24, veil: 0.6, disp: 0, refr: 0.3 }) });
    }
    const contrast = typeof matchMedia !== 'undefined' && matchMedia('(prefers-contrast: more)').matches;
    if (contrast && opts.respectContrast !== false) {
      opts = Object.assign({}, opts, { params: Object.assign({}, opts.params, A11Y_CONTRAST) });
    }
    const wantGL = opts.engine === 'webgl' || (opts.engine !== 'dom' && opts.background != null);
    let engine;
    if (wantGL) {
      try { engine = new GLEngine(opts); } catch (e) { console.warn('[liquid-glass] WebGL engine unavailable, using DOM engine:', (e && e.message) || e); }
    }
    if (!engine) engine = new DOMEngine(opts);
    const api = {
      engine: engine.kind,
      add(t, o) { engine.add(t, o); return api; },
      remove(t) { engine.remove(t); return api; },
      set(p) { engine.set(p); return api; },
      opacity(v) { engine.set({ opacity: v }); return api; },
      /** Materialize elements in (lensing ramps up) or out. */
      show(t) { engine.show(t, true); return api; },
      hide(t) { engine.show(t, false); return api; },
      /** Morph one glass element into another (button -> menu, like Apple's glassEffectID transitions).
          `open` (default true): `from` dissolves into `to`; false reverses it. Returns a Promise. */
      morph(from, to, opt) { return morph(engine, from, to, opt || {}); },
      /** Animated tab bar: resting pill + liquid droplet on press & slide. Returns a controller with select(i). */
      tabbar(t, o) { return engine.tabbar(t, o); },
      /** Programmatically move a draggable element (offset from its layout position, CSS px). */
      moveTo(t, x, y, animate = true) { const it = engine.item(t); if (it && it.motion) it.motion.moveTo(x, y, animate); return api; },
      get params() { return engine.P; },
      destroy() { offA11y(); engine.destroy(); },
      _engine: engine,
    };
    /* Fusion: accessibility settings can flip while the page is open; follow them live. */
    const mqs = [], baseP = Object.assign({}, DEFAULTS, PRESETS[original.preset] || {}, cleanParams(original.params || {}, 'params'));
    const reapply = () => {
      if (typeof matchMedia === 'undefined') return;
      REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const P = Object.assign({}, baseP);
      if (original.respectReducedTransparency !== false && matchMedia('(prefers-reduced-transparency: reduce)').matches) Object.assign(P, { frost: 24, veil: 0.6, disp: 0, refr: 0.3 });
      if (original.respectContrast !== false && matchMedia('(prefers-contrast: more)').matches) Object.assign(P, A11Y_CONTRAST);
      engine.set(P);
    };
    if (typeof matchMedia !== 'undefined') {
      for (const q of ['(prefers-reduced-motion: reduce)', '(prefers-reduced-transparency: reduce)', '(prefers-contrast: more)']) {
        const m = matchMedia(q);
        if (m.addEventListener) { m.addEventListener('change', reapply); mqs.push(m); }
      }
    }
    function offA11y() { mqs.forEach((m) => m.removeEventListener('change', reapply)); }
    return api;
  }

  /* Feature probe. A WebGL2 context created here and left alive counts against the browser's live
     context limit for as long as this module is loaded, so hand it straight back. */
  const probeWebGL2 = () => {
    if (typeof document === 'undefined') return false;
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      if (!gl) return false;
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
      return true;
    } catch (e) { return false; }
  };

  return {
    version: '2.1.0',
    upstreamVersion: '1.2.0',
    create,
    recommend,
    presets: PRESETS,
    defaults: DEFAULTS,
    bakeMaps,
    Spring,
    supports: { webgl2: probeWebGL2(), svgBackdrop: isChromium },
    /** Install (or remove with null) a WASM baker: fn(w, h, r, Float32Array(20)) → {W,H,disp,spec,shade,scale}. */
    useWasm(fn) { wasmBaker = typeof fn === 'function' ? fn : null; return !!wasmBaker; },
    get wasm() { return !!wasmBaker; },
    /** Bakes the displacement/specular/shade maps for one element (uses WASM when installed). */
    bake(w, h, r, params) { return bakeMaps(w, h, r, Object.assign({}, DEFAULTS, cleanParams(params || {}, 'params'))); },
  };
});
