/*!
 * React bindings for the fused Liquid Glass engine. MIT License (c) 2026 Schnitzze.
 * No JSX, no build step needed. React 18+ is a peer dependency.
 *
 *   import { Glass, useLiquidGlass } from 'liquid-glass-fusion/react';
 *   <Glass as="nav" preset="regular" role="navbar">…</Glass>
 *
 * For a complete set of ready-made controls (Button, Switch, Slider, Sheet, TabBar…)
 * use glisse (https://github.com/0kzh/glisse) — it inspired the rim values used here.
 */
import { createElement, forwardRef, useEffect, useRef } from 'react';
import LiquidGlass from './liquid-glass.mjs';

const shared = new Map();
function acquire(key, opts) {
  let e = shared.get(key);
  if (!e) { e = { lg: LiquidGlass.create(opts), n: 0 }; shared.set(key, e); }
  e.n++;
  return e.lg;
}
function release(key) {
  const e = shared.get(key);
  if (e && --e.n <= 0) { e.lg.destroy(); shared.delete(key); }
}

/**
 * Attach glass to a ref'd element. `background` (selector/element) switches to the
 * WebGL2 engine; without it the DOM engine refracts live page content.
 */
export function useLiquidGlass(ref, { preset = 'auto', background = null, ...options } = {}) {
  const optsKey = JSON.stringify(options);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const key = background ? 'gl:' + (typeof background === 'string' ? background : 'el') + ':' + preset : 'dom:' + preset;
    const lg = acquire(key, background ? { background, preset } : { engine: 'dom', preset });
    lg.add(el, options);
    return () => { lg.remove(el); release(key); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, preset, background, optsKey]);
}

/** <Glass as="div" preset="regular" role="card" …glass options>children</Glass> */
export const Glass = forwardRef(function Glass(props, forwarded) {
  const { as = 'div', preset, background, role, surface, tint, tintA, frost, ior, thickness, bezel, disp, refr, group, mergeK, draggable, interactive, radius, tone, ...rest } = props;
  const inner = useRef(null);
  const setRef = (node) => {
    inner.current = node;
    if (typeof forwarded === 'function') forwarded(node);
    else if (forwarded) forwarded.current = node;
  };
  const options = Object.fromEntries(Object.entries({ role, surface, tint, tintA, frost, ior, thickness, bezel, disp, refr, group, mergeK, draggable, interactive, radius, tone }).filter(([, v]) => v !== undefined));
  useLiquidGlass(inner, { preset, background, ...options });
  return createElement(as, { ...rest, ref: setRef });
});

export default Glass;
