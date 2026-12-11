# Liquid Glass: what Apple documents, and how Fusion implements it

Sources (official, read in December 2026):
- WWDC25 session 219, *Meet Liquid Glass*: https://developer.apple.com/videos/play/wwdc2025/219/
- *Adopting Liquid Glass*: https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass
- Human Interface Guidelines, *Materials*: https://developer.apple.com/design/human-interface-guidelines/materials
- WWDC25 session 323, *Build a SwiftUI app with the new design* (notes: https://wwdcnotes.com/documentation/wwdc25-323-build-a-swiftui-app-with-the-new-design/)
- Community reference (not official): https://github.com/conorluddy/LiquidGlassReference

Fusion reimplements the *documented behaviour* on the web. It does not use any Apple code or assets.

| Apple behaviour (quote or paraphrase) | Fusion |
|---|---|
| **Lensing**: previous materials scatter light, Liquid Glass "dynamically bends, shapes and concentrates light in real time" | WebGL2 optics: superellipse SDF, bevel height profile, Snell refraction, dispersion, Fresnel, specular rim |
| **Materialization**: objects "materialize in and out by gradually modulating the light bending and lensing", not by fading | `lg.show(el)` / `lg.hide(el)`, `add(el, { hidden: true })`: a spring ramps refraction, thickness, shadow and coverage; content fades in late |
| **Interactive**: the material "illuminates from within", glow starts under the finger and spreads to nearby glass; elements flex on touch | touch glow in the shader, press zoom with a small bounce (`pressScale`), glow reaches neighbouring glass. Gel stretch while dragging is off by default (`motion: 'firm'`) |
| **Lift into glass**: knobs of sliders and toggles "transform into Liquid Glass during interaction"; the resting state stays quiet | `add(el, { lift: true })`: solid at rest, glass while pressed. CSS can use `--lg-lift` (0..1) to fade the solid look |
| **Morphing**: controls morph into menus and popovers, "the bubble simply pops open" (`glassEffectID`, `GlassEffectContainer`) | `lg.morph(from, to, { open, duration })`: FLIP animation with a slightly bouncy ease plus materialize; merging blobs use `group` + `mergeK` (smooth min) |
| **Adaptivity**: small elements flip light/dark with the backdrop; large ones (menus, sidebars) adapt but do not flip | tone flips only for elements with min(w,h) <= 150 px |
| **Larger glass looks thicker**: deeper shadow, stronger lensing, softer scattering | per-element `sizeK` scales thickness, refraction and shadow (`sizeAdapt: false` disables) |
| **Shadows get stronger over text, weaker over plain light backgrounds** | shadow scaled by measured backdrop busyness |
| **Regular** variant blurs and adjusts luminosity for legibility; **Clear** is permanently more transparent and needs a dimming layer (35 % dark over bright content) | presets `apple`/`default` (regular) and `clear`; one `opacity` knob drives frost + veil |
| Never mix regular and clear | documented rule, see `LIQUID_GLASS_AI_RULES.md` |
| Use glass sparingly, only for the navigation/control layer; no glass on glass; combine effects in one container for performance | one shared canvas = one "container": backdrop blur pyramid is built once and shared |
| Respect Reduce Transparency / Reduce Motion / Increase Contrast | media queries followed live (frostier glass, no springs) |
| Concentric shapes, rounder controls | corner radii read from CSS; use `border-radius` that nests with the parent |
| Scroll edge effect: content dissolves under glass | `.lg-scroll-edge` CSS helper (mask fade) |

## Performance (what changed and why)

1. **Draw on change only.** Shapes, parameters and backdrop are hashed; an unchanged frame costs nothing.
2. **Cached backdrop.** Scene and blur pyramid are rebuilt only when the backdrop changes (`liveBackground: false` for a static canvas).
3. **Scissored glass pass.** The expensive glass shader runs only inside tight boxes around each shape (plus shadow/merge margin); the rest is a plain blit. Measured on a software rasteriser: one small element 20 ms vs ~200 ms for ten elements, i.e. cost follows glass area.
4. **Interior fast path.** Flat interiors skip edge reflection and contact-ring work.
5. **Adaptive resolution.** Slow frames lower the render scale down to 55 %.

Things Apple does that a web page cannot: sample other native windows, use the GPU's real compositor, system-level device settings such as the iOS 26 "Tinted" look.
