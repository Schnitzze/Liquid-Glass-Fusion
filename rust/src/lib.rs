//! liquid-glass-core: the CPU half of the Liquid Glass fusion.
//!
//! Bakes the displacement, specular and contact-shade maps for one glass element with exactly the
//! same physics as the JS reference (`bakeMaps` in `src/core/engine.src.js`) and the GLSL shader:
//! squircle SDF, bevel height profile, Snell refraction, rim line, glare, Schlick-Fresnel, contact shade.
//!
//! Three ways to use it:
//! * Rust:   `liquid_glass_core::bake(w, h, radius, &Params::default())`
//! * C ABI:  `lg_bake` / `lg_*` (see `include/liquid_glass.h`), usable from C, C++, Python, Go, C#, Zig, ...
//! * WASM:   the same C ABI exported from `wasm32-unknown-unknown`, loaded by `dist/liquid-glass-wasm.mjs`.
//!
//! Math uses `libm` + f64 so native and WASM results are bit-identical and match the JS reference.
#![cfg_attr(not(feature = "std"), no_std)]
#![allow(clippy::many_single_char_names)]

extern crate alloc;
use alloc::boxed::Box;
use alloc::vec;
use alloc::vec::Vec;

#[cfg(target_arch = "wasm32")]
#[global_allocator]
static ALLOC: dlmalloc::GlobalDlmalloc = dlmalloc::GlobalDlmalloc;

#[cfg(all(target_arch = "wasm32", not(feature = "std")))]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

use libm::{exp, fabs, pow, rint, sqrt};

/// Number of f32 values in the flat parameter array used by the C ABI / WASM.
pub const PARAM_COUNT: usize = 20;

/// Bake parameters. Field order == flat array order (see [`Params::from_slice`]).
#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(C)]
pub struct Params {
    pub ior: f64,
    pub thickness: f64,
    pub bezel: f64,
    pub base: f64,
    pub refr: f64,
    /// 0 convex squircle, 1 circle, 2 lip
    pub profile: f64,
    pub corner_n: f64,
    pub light_angle: f64,
    pub shadow_r: f64,
    pub glare_r: f64,
    pub rim_w: f64,
    pub rim_i: f64,
    pub rim_far: f64,
    pub glare_conv: f64,
    pub glare_far: f64,
    pub glare_i: f64,
    pub fresnel: f64,
    pub contact: f64,
    pub shadow_a: f64,
    /// 0 or 1
    pub no_invert: f64,
}

impl Default for Params {
    /// Same values as `DEFAULTS` in the JS engine (the `default` preset).
    fn default() -> Self {
        Params {
            ior: 1.5,
            thickness: 44.0,
            bezel: 30.0,
            base: 0.0,
            refr: 1.0,
            profile: 0.0,
            corner_n: 3.25,
            light_angle: -135.0,
            shadow_r: 28.0,
            glare_r: 12.0,
            rim_w: 1.6,
            rim_i: 0.8,
            rim_far: 0.55,
            glare_conv: 2.0,
            glare_far: 0.5,
            glare_i: 0.5,
            fresnel: 0.35,
            contact: 1.0,
            shadow_a: 0.22,
            no_invert: 1.0,
        }
    }
}

impl Params {
    /// Builds parameters from a flat slice in field order (missing values keep their defaults).
    pub fn from_slice(v: &[f32]) -> Params {
        let mut p = Params::default();
        let f: [&mut f64; PARAM_COUNT] = [
            &mut p.ior, &mut p.thickness, &mut p.bezel, &mut p.base, &mut p.refr, &mut p.profile,
            &mut p.corner_n, &mut p.light_angle, &mut p.shadow_r, &mut p.glare_r, &mut p.rim_w,
            &mut p.rim_i, &mut p.rim_far, &mut p.glare_conv, &mut p.glare_far, &mut p.glare_i,
            &mut p.fresnel, &mut p.contact, &mut p.shadow_a, &mut p.no_invert,
        ];
        for (dst, src) in f.into_iter().zip(v.iter()) {
            *dst = *src as f64;
        }
        p
    }
}

/// Result of [`bake`]: three RGBA8 images of size `w × h` plus the displacement scale for `feDisplacementMap`.
#[derive(Clone, Debug)]
pub struct Bake {
    pub w: u32,
    pub h: u32,
    /// R = x offset, G = y offset (128 = none), B = 128, A = 255
    pub disp: Vec<u8>,
    /// white with alpha = specular (rim + glare + Fresnel)
    pub spec: Vec<u8>,
    /// black with alpha = contact shade
    pub shade: Vec<u8>,
    /// value for `feDisplacementMap scale`
    pub scale: f64,
}

#[inline]
fn clamp(x: f64, a: f64, b: f64) -> f64 {
    if x < a { a } else if x > b { b } else { x }
}
/// `sqrt(x² + y²)` without libm's slower correctly-rounded hypot (inputs here never over/underflow).
#[inline]
fn hyp(x: f64, y: f64) -> f64 {
    sqrt(x * x + y * y)
}
/// `x^e` with multiplication chains for the small integer exponents the presets use; libm `pow` otherwise.
#[inline]
fn powf(x: f64, e: f64) -> f64 {
    if e == 2.0 {
        x * x
    } else if e == 1.0 {
        x
    } else if e == 3.0 {
        x * x * x
    } else if e == 4.0 {
        let q = x * x;
        q * q
    } else if e == 0.5 {
        sqrt(x)
    } else if e == 0.25 {
        sqrt(sqrt(x))
    } else {
        pow(x, e)
    }
}
#[inline]
fn lerp(a: f64, b: f64, t: f64) -> f64 {
    a + (b - a) * t
}
#[inline]
fn sstep(a: f64, b: f64, x: f64) -> f64 {
    let t = clamp((x - a) / (b - a), 0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}
/// `Uint8ClampedArray` semantics: clamp to 0..255 and round half to even.
#[inline]
fn to_u8(v: f64) -> u8 {
    if v.is_nan() { return 0; }
    rint(clamp(v, 0.0, 255.0)) as u8
}

/// Bevel height profile, x in 0..1 (0 = outer edge).
fn prof_h(x: f64, profile: f64) -> f64 {
    let x = clamp(x, 0.0, 1.0);
    let q = 1.0 - x;
    let q2 = q * q;
    let cv = sqrt(sqrt((1.0 - q2 * q2).max(0.0)));
    let p = profile as i32;
    if p == 1 {
        return sqrt((1.0 - q * q).max(0.0));
    }
    if p == 2 {
        let s = x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
        return cv * (1.0 - 0.32 * s);
    }
    cv
}

/// Superellipse rounded-rect signed distance (negative inside).
struct Sdf {
    hw: f64,
    hh: f64,
    r: f64,
    n: f64,
}

impl Sdf {
    fn new(w: f64, h: f64, r: f64, corner_n: f64) -> Sdf {
        let hw = w / 2.0;
        let hh = h / 2.0;
        let min_half = hw.min(hh);
        let rr = r.min(min_half);
        let mut rad = rr * 1.528;
        let mut n = corner_n;
        if rad > min_half {
            n = lerp(corner_n, 2.0, clamp((rad - min_half) / (min_half * 0.528 + 1e-6), 0.0, 1.0));
            rad = min_half;
        }
        Sdf { hw, hh, r: rad, n }
    }
    #[inline]
    fn at(&self, x: f64, y: f64) -> f64 {
        let dx = fabs(x) - self.hw + self.r;
        let dy = fabs(y) - self.hh + self.r;
        let mx = dx.max(0.0);
        let my = dy.max(0.0);
        let c = if mx > 0.0 && my > 0.0 {
            if self.n < 2.02 {
                hyp(mx, my)
            } else {
                let m = mx.max(my);
                m * pow(powf(mx / m, self.n) + powf(my / m, self.n), 1.0 / self.n)
            }
        } else {
            mx.max(my)
        };
        c + dx.max(dy).min(0.0) - self.r
    }
}

/// Bakes the three maps for an element of `w × h` CSS px with corner radius `r`.
pub fn bake(w: f64, h: f64, r: f64, p: &Params) -> Bake {
    let ww = rint(w).max(2.0) as usize;
    let hh_i = rint(h).max(2.0) as usize;
    let (wf, hf) = (ww as f64, hh_i as f64);
    let sdf = Sdf::new(wf, hf, r, p.corner_n);
    let min_half = wf.min(hf) / 2.0;
    let bw = clamp(p.bezel, 1.0, min_half * 0.98);
    let t = p.thickness * (bw / p.bezel.max(1.0));
    let a = p.light_angle * core::f64::consts::PI / 180.0;
    let (lx, ly) = (libm::cos(a), libm::sin(a));
    let eta = 1.0 / p.ior.max(1.0);
    let n_px = ww * hh_i;
    let mut dxs = vec![0.0f64; n_px];
    let mut dys = vec![0.0f64; n_px];
    let mut spec = vec![0u8; n_px * 4];
    let mut shade = vec![0u8; n_px * 4];
    let sband = (p.shadow_r * 0.5).max(2.0);
    let mut max_d = 0.5f64;
    let band = bw.max(p.glare_r * 3.0).max(p.rim_w * 2.0) + 2.0;
    let no_invert = p.no_invert != 0.0;

    for y in 0..hh_i {
        let py = y as f64 + 0.5 - hf / 2.0;
        for x in 0..ww {
            let px = x as f64 + 0.5 - wf / 2.0;
            // Far from every edge (even allowing for the corner cut) → outside the baked band, skip the SDF.
            if (sdf.hw - fabs(px)).min(sdf.hh - fabs(py)) > band + sdf.r {
                continue;
            }
            let d = sdf.at(px, py);
            if d > 0.0 {
                continue;
            }
            let d_in = -d;
            if d_in > band {
                continue;
            }
            let mut gx = sdf.at(px + 0.5, py) - sdf.at(px - 0.5, py);
            let mut gy = sdf.at(px, py + 0.5) - sdf.at(px, py - 0.5);
            let mut gl = hyp(gx, gy);
            if gl == 0.0 { gl = 1.0; }
            gx /= gl;
            gy /= gl;
            let xx = d_in / bw;
            let mut hgt = 1.0;
            let mut slope = 0.0;
            if xx < 1.0 {
                let xc = xx.max(0.002);
                let e = 0.002;
                let xa = (xc - e).max(0.0);
                let xb = (xc + e).min(1.0);
                hgt = prof_h(xc, p.profile);
                slope = ((prof_h(xb, p.profile) - prof_h(xa, p.profile)) / (xb - xa)) * (t / bw);
            }
            // N = normalize(n2*slope, 1); refract I = (0,0,-1)
            let mut nx = gx * slope;
            let mut ny = gy * slope;
            let mut nz = 1.0;
            let nl = sqrt(nx * nx + ny * ny + nz * nz);
            nx /= nl;
            ny /= nl;
            nz /= nl;
            let cosi = nz;
            let k2 = 1.0 - eta * eta * (1.0 - cosi * cosi);
            let c = eta * cosi - sqrt(k2.max(0.0));
            let rx = c * nx;
            let ry = c * ny;
            let rz = -eta + c * nz;
            let depth = hgt * t + p.base;
            let den = (-rz).max(0.06);
            let mut ox = (rx / den) * depth * p.refr;
            let mut oy = (ry / den) * depth * p.refr;
            let dl = hyp(ox, oy);
            let lim = (min_half - d_in).max(0.0) * 0.9 + 0.5;
            if no_invert && dl > lim {
                ox *= lim / dl;
                oy *= lim / dl;
            }
            let i = y * ww + x;
            dxs[i] = ox;
            dys[i] = oy;
            max_d = max_d.max(fabs(ox)).max(fabs(oy));
            // specular: rim line + glare + Fresnel
            let ndl = gx * lx + gy * ly;
            let rim_m = 1.0 - sstep(p.rim_w * 0.3, p.rim_w, d_in);
            let rim_a = lerp(0.25, 1.0, powf(fabs(ndl), 1.6)) * if ndl >= 0.0 { 1.0 } else { p.rim_far };
            let ang = powf(ndl.max(0.0), p.glare_conv) + p.glare_far * powf((-ndl).max(0.0), p.glare_conv);
            let geo = exp(-d_in / p.glare_r.max(0.5));
            let f1 = 1.0 - clamp(nz, 0.0, 1.0);
            let f2 = f1 * f1;
            let f = f2 * f2 * f1;
            let al = clamp(rim_m * rim_a * p.rim_i + ang * geo * p.glare_i * 0.5 + f * p.fresnel * 0.5, 0.0, 1.0);
            spec[i * 4] = 255;
            spec[i * 4 + 1] = 255;
            spec[i * 4 + 2] = 255;
            spec[i * 4 + 3] = to_u8(al * 255.0);
            // contact shade: the shadow under the glass, refracted into the rim
            let sh = clamp(exp(-(d_in + hyp(ox, oy)) / sband) * p.contact * 0.28 * p.shadow_a / 0.22, 0.0, 0.6);
            shade[i * 4 + 3] = to_u8(sh * 255.0);
        }
    }

    let mut disp = vec![0u8; n_px * 4];
    for i in 0..n_px {
        disp[i * 4] = to_u8(128.0 + (dxs[i] / max_d) * 127.0);
        disp[i * 4 + 1] = to_u8(128.0 + (dys[i] / max_d) * 127.0);
        disp[i * 4 + 2] = 128;
        disp[i * 4 + 3] = 255;
    }
    Bake { w: ww as u32, h: hh_i as u32, disp, spec, shade, scale: (max_d * 2.0 * 255.0) / 254.0 }
}

// ───────────────────────────── C ABI / WASM ─────────────────────────────

/// Opaque handle returned by [`lg_bake`].
pub struct LgBake(Bake);

/// Bakes maps. `params` points to `PARAM_COUNT` f32 values (field order of [`Params`]); may be null for defaults.
/// Returns a handle to free with [`lg_free`]. Never returns null for valid sizes.
///
/// # Safety
/// `params` must be null or point to at least `n_params` readable f32 values.
#[no_mangle]
pub unsafe extern "C" fn lg_bake(w: f64, h: f64, r: f64, params: *const f32, n_params: u32) -> *mut LgBake {
    let p = if params.is_null() {
        Params::default()
    } else {
        Params::from_slice(core::slice::from_raw_parts(params, n_params as usize))
    };
    Box::into_raw(Box::new(LgBake(bake(w, h, r, &p))))
}
/// Width in px of the baked maps.
#[no_mangle] pub extern "C" fn lg_width(b: *const LgBake) -> u32 { unsafe { (*b).0.w } }
/// Height in px of the baked maps.
#[no_mangle] pub extern "C" fn lg_height(b: *const LgBake) -> u32 { unsafe { (*b).0.h } }
/// `feDisplacementMap` scale.
#[no_mangle] pub extern "C" fn lg_scale(b: *const LgBake) -> f64 { unsafe { (*b).0.scale } }
/// Pointer to `w*h*4` RGBA bytes of the displacement map (valid until `lg_free`).
#[no_mangle] pub extern "C" fn lg_disp(b: *const LgBake) -> *const u8 { unsafe { (*b).0.disp.as_ptr() } }
/// Pointer to `w*h*4` RGBA bytes of the specular map.
#[no_mangle] pub extern "C" fn lg_spec(b: *const LgBake) -> *const u8 { unsafe { (*b).0.spec.as_ptr() } }
/// Pointer to `w*h*4` RGBA bytes of the contact-shade map.
#[no_mangle] pub extern "C" fn lg_shade(b: *const LgBake) -> *const u8 { unsafe { (*b).0.shade.as_ptr() } }
/// Frees a handle from `lg_bake` (null is allowed).
///
/// # Safety
/// `b` must come from `lg_bake` and not be freed twice.
#[no_mangle]
pub unsafe extern "C" fn lg_free(b: *mut LgBake) {
    if !b.is_null() {
        drop(Box::from_raw(b));
    }
}
/// Number of f32 parameters expected by `lg_bake`.
#[no_mangle] pub extern "C" fn lg_param_count() -> u32 { PARAM_COUNT as u32 }
/// Library version as `major*10000 + minor*100 + patch`.
#[no_mangle] pub extern "C" fn lg_version() -> u32 { 20000 }

/// Allocates `n` bytes inside the module (for hosts that must write parameters into WASM memory).
#[no_mangle]
pub extern "C" fn lg_alloc(n: usize) -> *mut u8 {
    let mut v: Vec<u8> = Vec::with_capacity(n.max(1));
    let p = v.as_mut_ptr();
    core::mem::forget(v);
    p
}
/// Frees memory from `lg_alloc`.
///
/// # Safety
/// `p`/`n` must be exactly a pointer and size previously passed through `lg_alloc`.
#[no_mangle]
pub unsafe extern "C" fn lg_dealloc(p: *mut u8, n: usize) {
    if !p.is_null() {
        drop(Vec::from_raw_parts(p, 0, n.max(1)));
    }
}
