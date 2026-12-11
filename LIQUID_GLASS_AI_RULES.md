# Liquid Glass — Rules & Rebuild Spec for AI Agents

> Read this whole file before writing or changing any glass code. It is the contract for this repo:
> what Liquid Glass *is* optically, how this library implements it, which parameters to pick,
> and the mistakes that make it look fake. Structure follows the original
> `LIQUID_GLASS_AI_INSTRUCTIONS.md` from Schnitzze/Liquid-Glass; values are taken from the code in `src/`.

---

## 0. Mission

Liquid Glass is a **lens**, not a blur. A correct rebuild has all of these, or it is just glassmorphism:

1. **Flat clear center, curved rim** — content in the middle is (nearly) undistorted; the rim bends it hard.
2. **Snell refraction** through a squircle-profiled bevel — content near the edge stretches and wraps around the outline.
3. **Spectral dispersion** — several wavelengths refracted separately → continuous rainbow fringes on contrast edges (never a 3-px RGB offset).
4. **Specular rim** — a hairline brightest on the side facing the light, weaker on the far side (internal reflection), plus Fresnel near grazing angles.
5. **Contact shade** — the shadow under the glass seen *through* the rim (the grey inner ring that makes glass read as thick on white).
6. **Adaptivity** — veil and foreground color flip light/dark with what is behind.
7. **Motion** — springs, not tweens: press energizes (scale ≈ 1.05) and glows; drag stretches like jelly; selections flow as one liquid surface.

If you can only do one thing well, do #1 + #2. Blur is the *least* important ingredient (Apple's Clear material barely blurs).

---

## 1. Architecture of this repo (do not reinvent it)

| Tier | When | How | File |
|---|---|---|---|
| **WebGL2 engine** | Background is an `<img>`, `<video>`, `<canvas>` or `{colors:[…]}` | One full-screen shader per container: SDF of every glass, per-pixel Snell + dispersion + Fresnel + rim, liquid merge via smooth-min | `src/core/engine.src.js` (`GLEngine`) + `src/core/shaders.js` |
| **DOM engine (Chromium)** | Glass over live HTML | Displacement + specular + shade maps **baked on the CPU with the same physics** (`bakeMaps`) → SVG `backdrop-filter: url(#…)` with 3-channel dispersion | `DOMEngine` |
| **DOM fallback (Safari/Firefox)** | No SVG backdrop filters | `blur()+saturate()+brightness()` + iOS-measured rim via inset shadows | `DOMEngine` (`!isChromium`) |
| **CSS-only** | No JS / progressive base | `.lg` classes, same tokens | `src/liquid-glass.css` |
| **Web component** | Declarative HTML | `<liquid-glass preset role …>` sharing one engine per preset/background | `src/liquid-glass-element.mjs` |
| **React** | React 18+ | `useLiquidGlass(ref, opts)`, `<Glass as=…>` | `src/react.mjs` |

Rules:
- **One source of truth for optics.** Shader math lives in `shaders.js`; `bakeMaps()` must stay numerically equivalent. If you change one, change the other.
- **Never** edit `dist/` by hand. Run `npm run build`.
- **Never** create one WebGL context per element. One engine per background/container.
- Engine selection is automatic (`create()`): `background` given → WebGL2, else DOM. Respect it.

### 1.1 Rust core (`rust/`)
- `bake()` in `rust/src/lib.rs` is a line-by-line port of `bakeMaps()` in `src/core/engine.src.js`. **They must stay byte-identical.** After changing either, run `(cd rust && cargo build --release --examples) && node tools/golden.mjs`; it must print `PASS`.
- Parameter order is fixed (20 × f32): `ior thickness bezel base refr profile cornerN lightAngle shadowR glareR rimW rimI rimFar glareConv glareFar glareI fresnel contact shadowA noInvert`. JS (`MAP_KEYS`), Rust (`Params::from_slice`), the C header and `bindings/python` must agree.
- `no_std` + `libm` + f64 on purpose (deterministic across native and WASM). Do not switch to `std` math or f32 without re-running the golden test.
- WASM build: `tools/build-wasm.sh` → `prebuilt/liquid_glass_core.wasm`. It is **opt-in** (`initWasm()`): measured no faster than V8 in Chromium.
- Do not claim a speed-up you did not measure (`rust/examples/bench.rs`, `demo/bench.html`).

---

## 2. Physics spec

### 2.1 Shape — superellipse SDF
Rounded rect with superellipse corners `|x|ⁿ + |y|ⁿ = Rⁿ`, `n = cornerN`.
- `n = 2` circle, **`n ≈ 3.25` ≈ iOS continuous corners (default)**, `n = 4` CSS `squircle`.
- CSS radius `r` maps to superellipse radius `R = 1.528 r` (same visual corner size). If `R` exceeds the half-size, `n` blends back toward 2 (pills stay pills).
- CSS `corner-shape` is honoured: `round → 2`, `squircle → 4`, `superellipse(K) → 2^K`.

### 2.2 Height profile across the bevel (`x` = distance-in / bezel, 0 at edge → 1 inner)
- `profile 0` convex squircle: `h = (1 − (1 − x)⁴)^¼` **(default, Apple look)**
- `profile 1` circle: `h = √(1 − (1 − x)²)` (domes, orbs, magnifiers)
- `profile 2` lip: squircle with a dip (`1 − 0.32·smootherstep`)
Surface height = `h · thickness + base`. Center (`x ≥ 1`) is flat.

### 2.3 Refraction
Normal `N = normalize(∇sdf · slope, 1)` with `slope = h'(x) · thickness / bezel`. View ray `I = (0,0,−1)`.
`R = refract(I, N, 1/ior)`; offset = `R.xy / max(−R.z, 0.06) · depth · refr`.
With `noInvert: true` the offset is clamped so samples never cross the medial axis (bars, buttons). `noInvert: false` gives real-glass inversion (droplets, the crystal orb).

### 2.4 Dispersion
`dispN` wavelengths `t ∈ [0,1]`, each with `ior(t) = ior · (1 + disp·(t − 0.5))`-style spread; weights are Gaussians approximating colour matching:
`r = g(t,.10,.20) + .16·g(t,1,.12)`, `g = g(t,.5,.18)`, `b = g(t,.88,.18)`, normalised per channel.
The DOM path approximates with 3 displacement passes (scales `1−disp`, `1`, `1+disp`) screen-blended.

### 2.5 Light
- **Rim line**: width `rimW` px, strength `rimI`, brightness `∝ |N·L|^1.6`, far side × `rimFar`.
- **Glare**: `(max(N·L,0)^glareConv + glareFar·max(−N·L,0)^glareConv) · exp(−d/glareR) · glareI`, tinted by the content colour in OKLab — brighten what's there, don't paint white.
- **Fresnel**: Schlick `(1 − cosθ)⁵ · fresnel`.
- `lightAngle` −135° = light from the top-left (iOS).
- iOS 26.1 measurements (from glisse) used for the fallback: rim gone ~**1.22 px** in; shine **0.30** on light pages, **0.13** on dark; plus a **0.5 px** edge hairline.

### 2.6 Liquid merge
Elements with the same `group` merge with polynomial smooth-min over their SDFs, distance `mergeK` px. Groups must be contiguous in the uniform array (the engine sorts them).

---

## 3. Choosing parameters

Always start from a preset, then override ≤ 3 params.

**Opacity is one knob:** `lg.opacity(v)` / `params.opacity` (0 clear … 1 frosted) sets `frost` and `veil` together. Offer exactly this one control to users instead of exposing blur and veil separately.

**Apple animations (use these, do not fake them with CSS fades):** `lg.show/hide(el)` to appear/disappear (materialize), `add(el,{lift:true})` for slider/switch knobs (solid at rest, glass on touch; fade the solid look with `var(--lg-lift)`), `lg.morph(button, panel)` for button-to-menu, `add(el,{hidden:true})` for a panel that starts hidden. Never put glass on glass, never use more than ~10 glass elements (hard limit 10 per engine), keep glass on the control/navigation layer only. Details and sources: `docs/APPLE_REFERENCE.md`.

**Motion is firm by default** (no jelly, no press zoom, critically damped tab bar), like Apple. `motion: 'liquid'` in `create()` brings back the jelly. Do not add wobble to controls unless asked.

| Preset | Use for | Key values |
|---|---|---|
| `default` / `apple` | **the firm iOS 26 look, use this unless told otherwise**: thin rim lens, flat vibrant interior | frost 7, veil .14, bezel 16, thickness 22, disp .05 |
| `liquid` | softer, clearer, stronger edge lensing | frost 1.2, disp .22, refr 1.5 |
| `regular` | bars, toolbars, sidebars, sheets over text/UI | frost 9, veil .32, disp .04 |
| `clear` | over photos, video, maps; media controls | frost 3, veil .08, disp .10 |
| `thick` | modals, large sheets | frost 12, thickness 54 |
| `prism` | showcase / hero only | frost 0, disp .36, ior 1.6 |
| `subtle` | dense UI where glass must not distract | refr .7, disp .03 |
| `tinted` | primary/accent buttons | tint + tintA .3 |
| `crystal` | orbs, magnifier lens, Siri-style droplet | profile 1, bezel 70, noInvert false, zoom 1.25 |
| `auto` | default — per element via `recommend()` from role/size/surface | |

Decision rules:
1. **What is behind?** photo/video/gradient → `clear`. text/list/UI → `regular`. Solid colour → refraction is invisible; rely on rim + shadow (`subtle` with `rimI .95`, `shadowA .28`).
2. **Does it carry text?** Yes → frost ≥ 3 and veil ≥ .08, or text will be unreadable over busy content.
3. **Size.** `bezel ≤ 0.8 × half of the short side`. Small pills (< 80 px tall): bezel 12–24, disp ≤ .08 (the DOM engine enforces this).
4. **Dark vs light** is automatic (`data-lg-tone`, `--lg-fg`). Style text with `color: var(--lg-fg)`; never hard-code white on glass.
5. **Motion.** Interactive elements: leave `interactive` on. Draggables: `draggable: { bounds:'container', inertia:true }`.

---

## 4. API cheat sheet

```js
import LiquidGlass from 'liquid-glass-fusion';            // or <script src="dist/liquid-glass.js"> → window.LiquidGlass
const lg = LiquidGlass.create({ background: '#hero', preset: 'auto' }); // omit background → DOM engine
lg.add('.nav', { role: 'navbar' })
  .add('.fab', { role: 'button', preset: 'tinted' })
  .add('.blob', { group: 1, mergeK: 24 })
  .add('#lens', { draggable: true, profile: 1, bezel: 70, noInvert: false });
const tabs = lg.tabbar('.tabs');   tabs.select(2);           // emits 'lg:change'
lg.set({ ior: 1.6 });   lg.remove('.fab');   lg.destroy();
```
```html
<script type="module" src="dist/liquid-glass-element.mjs"></script>
<liquid-glass preset="regular" role="navbar">…</liquid-glass>
```
Events: `lg:dragstart`, `lg:drag`, `lg:dragend` (`{x,y,vx,vy}`), `lg:change` (`{index}`).
Each glass element exposes `--lg-ior`, `--lg-frost`, `--lg-bezel`, `--lg-disp`, … and `data-lg-tone`.

---

## 5. Hard rules (do / don't)

**Do**
- Keep the center clear. Distortion belongs to the rim.
- Put glass in a positioned container; the WebGL canvas is inserted behind the elements in that container.
- Make the background element same-origin or CORS-enabled (`crossorigin="anonymous"`) — WebGL can't read tainted images.
- Respect accessibility: `prefers-reduced-transparency` (frost 24, veil .6, no dispersion), `prefers-contrast: more` (veil .55, solid edge), `prefers-reduced-motion` (springs snap, no jelly). The engine follows these **live**; don't override unless the user asks.
- Remove glass with `lg.remove()` / `destroy()` — it restores every inline style it touched.

**Don't**
- Don't fake refraction with `transform: scale` on a copy, RGB `text-shadow` splits, or a white border.
- Don't stack glass on glass in the DOM engine (backdrop filters don't see other backdrop filters). Use the WebGL engine (one shader sees everything) or the tab-bar droplet.
- Don't animate `width/height` of DOM-engine glass every frame — each size change re-bakes maps (debounced 40 ms). Animate `scale/translate` instead.
- Don't use `filter: url()` (it distorts the element's own content). Refraction of what's *behind* needs `backdrop-filter`.
- Don't ship Apple assets (SF Symbols, wallpapers, logos, SF Pro). Use your own icons and images.
- Don't put more than **10** glass shapes in one WebGL engine (`MAXS` in the shader; extras are not drawn and a warning is logged). The tab bar and its droplet count too. Use several containers, or the DOM engine, for more.

---

## 6. Rebuilding from scratch (if `src/` is lost)

1. SDF + gradient for a superellipse rounded rect (§2.1). Test: gradient length ≈ 1 near the edge.
2. Height profile + slope (§2.2), refract (§2.3) → write a displacement field. Test: center offset = 0, edge offset max, offsets point inward.
3. Sample the background at `p + offset` per wavelength (§2.4). Test: black/white stripes show rainbow fringes only at the rim.
4. Add frost (separable Gaussian / mip pyramid), saturation, brightness, veil, tint.
5. Add rim, glare, Fresnel (§2.5), contact shade, drop shadow.
6. Merge with smooth-min (§2.6).
7. Bake the same field into a PNG for SVG `feDisplacementMap` (normalise to 0–255, `scale = 2·max·255/254`).
8. Springs: semi-implicit Euler at 240 Hz substeps, `k = (2π/response)²`, `c = 4π·damping/response`. Press scale 1.05, glow follows pointer.
9. Verify visually against §0 on: white page with text, dark photo, high-contrast stripes. If any item in §0 is missing, it is not done.

---

## 7. Credits
Core engine: **the-best-liquid-glass** (lzq20121022-tech, MIT). Rim measurements & CSS `corner-shape` idea: **glisse** (Kelvin Zhang, MIT). Layered CSS/SVG approach & Safari fallback idea: **nikdelvin/liquid-glass** (Nikita Stadnik, MIT). Spec structure & per-element CSS variables: **Schnitzze/Liquid-Glass**. See `THIRD_PARTY_NOTICES.md`.
