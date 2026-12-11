# Liquid Glass Fusion

A physically based recreation of the Liquid Glass material for the web: real Snell refraction through a squircle bevel, spectral dispersion, Fresnel, a light-facing specular rim, the refracted contact shadow, liquid merging, light/dark adaptivity and spring physics. It fuses the best parts of four open-source projects and adds fixes and new layers on top.

- **WebGL2 engine** for glass over images, video, canvas or gradients. Everything is computed per pixel.
- **DOM engine** for glass over live HTML. Chromium refracts through an SVG backdrop filter baked from the same physics. Safari and Firefox get a frosted fallback whose rim is measured from iOS.
- **CSS-only tier**: `.lg` classes that work without JavaScript.
- **`<liquid-glass>` web component** and **React bindings**.
- **Rust core** (`rust/`): the map baker as a `no_std` crate with a C ABI, WebAssembly build, and Python/C bindings. Output is byte-identical to the JS reference.
- **AI rules file**: [`LIQUID_GLASS_AI_RULES.md`](LIQUID_GLASS_AI_RULES.md), the spec and rules another AI follows to use or rebuild this.
- No runtime dependencies. About 100 KB unminified.

## Quick start

```html
<script type="module">
  import LiquidGlass from './dist/liquid-glass.mjs';
  const lg = LiquidGlass.create({ background: '#hero', preset: 'auto' }); // no background → DOM engine
  lg.add('.nav', { role: 'navbar' }).add('.btn', { role: 'button' });
  lg.tabbar('.tabs');
</script>
```

Declarative:

```html
<link rel="stylesheet" href="dist/liquid-glass.css">
<script type="module" src="dist/liquid-glass-element.mjs"></script>
<liquid-glass preset="regular" role="navbar">…</liquid-glass>
```

React:

```jsx
import { Glass } from './dist/react.mjs';
<Glass as="nav" preset="regular" role="navbar">…</Glass>
```

No JS:

```html
<div class="lg">Regular</div> <div class="lg lg--clear">Clear</div>
```

**Look:** the default is the firm iOS 26 look (`default` = `apple`): a thin lensing rim, a flat vibrant interior, no jelly and no press zoom. Pass `motion: 'liquid'` for the springy jelly. **One setting** controls how opaque the glass is: `lg.opacity(0.4)` or `params: { opacity: 0.4 }` (0 clear … 1 frosted; it drives blur and veil together).

Presets: `auto` · `default` · `regular` · `clear` · `thick` · `prism` · `liquid` · `apple` · `subtle` · `tinted` · `crystal`. The full parameter list is in [`src/index.d.ts`](src/index.d.ts), and the guidance on choosing values is in the [AI rules](LIQUID_GLASS_AI_RULES.md#3-choosing-parameters).

## Rust core, WASM and other languages

`rust/` (`liquid-glass-core`) bakes the displacement, specular and contact-shade maps with the same physics as the JS engine. A golden test (`node tools/golden.mjs`) compares it with the JS reference on 7 shapes: **0 bytes of difference**.

| Use | How |
|---|---|
| Rust | `liquid_glass_core::bake(w, h, radius, &Params::default())` → RGBA8 `disp`, `spec`, `shade` and the `feDisplacementMap` scale |
| C / C++ / Go / C# / Zig / Swift … | `rust/include/liquid_glass.h`, link `libliquid_glass_core` (`cd rust && cargo build --release`), see `bindings/c/example.c` |
| Python | `bindings/python/liquid_glass.py` (ctypes, no dependencies) |
| Browser | `import { initWasm } from './dist/liquid-glass-wasm.mjs'; await initWasm();`. Opt-in, falls back to JS |

**Measured, not promised:** the optimized Rust baker runs 1200×800 in ~54 ms natively (the JS baker needs ~160 ms in Node). In headless Chromium, however, the WASM build is **not faster** than V8's JIT (about 0.6–1.1×), so it is off by default. It exists for parity and for non-browser hosts. The browser keeps using the pure-JS path unless you call `initWasm()`.

Not included: a native `wgpu`/WGSL port of the glass shader. The per-pixel shader is still GLSL (WebGL2) only.

## Apple behaviours

Built from Apple's own documentation (see [`docs/APPLE_REFERENCE.md`](docs/APPLE_REFERENCE.md)): `lg.show()/hide()` materialize glass by ramping its lensing, `add(el, { lift: true })` makes a knob turn into glass only while touched, `lg.morph(button, menu)` pops a control open into a menu, larger glass gets thicker lensing and deeper shadows, and big surfaces do not flip light/dark.

## Performance (WebGL2 engine)

The glass shader only runs inside tight boxes around your elements, so cost follows glass area. Idle frames cost nothing: the engine hashes the shapes, parameters and backdrop and skips all GL work when nothing changed. With a static backdrop (`liveBackground: false` for a canvas) the scene and blur pyramid are cached and moving glass costs one shader pass per frame. Render resolution adapts down to 55 % of the DPR cap on slow GPUs (`adaptiveQuality: false` turns it off). Video and live canvases still redraw every frame.

## Android example app

`android/` holds a Kotlin app that runs the engine in a WebView. GitHub Actions builds the APK (workflow **android-apk**), see [`android/README.md`](android/README.md).

## Demo

```sh
npm run build         # JS dist
npm run build:wasm    # optional, needs Rust (see tools/build-wasm.sh)
npm run serve        # → http://localhost:5180/demo/
```


## What came from where

| Source | What was taken | License |
|---|---|---|
| [lzq20121022-tech/the-best-liquid-glass](https://github.com/lzq20121022-tech/the-best-liquid-glass) | The core engine and GLSL: Snell, dispersion, Fresnel, merge, tab bar, motion, baked SVG maps | MIT |
| [0kzh/glisse](https://github.com/0kzh/glisse) | iOS 26.1 rim measurements (1.22 px, shine 0.30/0.13, 0.5 px edge) for the fallback, CSS `corner-shape` support, the idea for the React layer | MIT |
| [nikdelvin/liquid-glass](https://github.com/nikdelvin/liquid-glass) | The layered CSS/SVG approach (blur → tint → rim → shadow) for the CSS-only tier and the Safari fallback | MIT |
| [Schnitzze/Liquid-Glass](https://github.com/Schnitzze/Liquid-Glass) | Structure of the AI spec; per-element `--lg-*` CSS variables | MIT |

## Improvements in this fusion

- **Accessibility, live**: `prefers-reduced-motion` (springs snap, no jelly), `prefers-contrast: more` and `prefers-reduced-transparency`. The engine follows changes while the page is open.
- **Correct tone over gradients**: glass on a light gradient on a dark page was toned dark. Gradient stops are now averaged.
- **Clean DOM refraction on small elements**: bezel, IOR and dispersion are capped where `feDisplacementMap` would shred the text. This was visible with `prism` on pills.
- **iOS-measured fallback rim** for Safari and Firefox instead of a generic 1 px inset.
- **CSS `corner-shape`** is honoured (`squircle` → n = 4, `superellipse(K)` → 2^K).
- **`--lg-ior`, `--lg-frost`, `--lg-bezel`, …** are set on every glass element for theming and debugging.
- **ES module build**, TypeScript types, web component, React hook.

## Limits

- The `prism` preset can still show colour artifacts on very small DOM glass in Chromium (SVG displacement maps are point-sampled). Prefer `regular`/`clear` there, or use the WebGL engine.
- WebGL engine: at most 10 glass shapes per container (`MAXS`). Use more containers or the DOM engine.
- DOM engine: true refraction only works in Chromium. Other browsers get the frosted fallback.
- Background images for the WebGL engine must be same-origin or CORS-enabled.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Liquid Glass is Apple's name for its design material. This project is an independent recreation and is not affiliated with Apple. It ships no Apple assets.
