"""Python binding for liquid-glass-core via ctypes (no dependencies).

    from liquid_glass import bake
    m = bake(300, 190, 34, ior=1.7, bezel=40)
    m.disp, m.spec, m.shade   # bytes, RGBA, m.w * m.h * 4
    m.scale

Build the library first:  cd rust && cargo build --release
"""
import ctypes, os, sys
from dataclasses import dataclass

KEYS = ["ior", "thickness", "bezel", "base", "refr", "profile", "cornerN", "lightAngle", "shadowR", "glareR",
        "rimW", "rimI", "rimFar", "glareConv", "glareFar", "glareI", "fresnel", "contact", "shadowA", "noInvert"]
DEFAULTS = dict(ior=1.5, thickness=44, bezel=30, base=0, refr=1, profile=0, cornerN=3.25, lightAngle=-135, shadowR=28,
                glareR=12, rimW=1.6, rimI=0.8, rimFar=0.55, glareConv=2, glareFar=0.5, glareI=0.5, fresnel=0.35,
                contact=1, shadowA=0.22, noInvert=1)


def _load():
    here = os.path.dirname(os.path.abspath(__file__))
    name = {"win32": "liquid_glass_core.dll", "darwin": "libliquid_glass_core.dylib"}.get(sys.platform, "libliquid_glass_core.so")
    for d in (os.environ.get("LIQUID_GLASS_LIB_DIR", ""), os.path.join(here, "..", "..", "rust", "target", "release"), here):
        p = os.path.join(d, name)
        if d and os.path.exists(p):
            return ctypes.CDLL(p)
    raise OSError(f"{name} not found - run `cargo build --release` in rust/ or set LIQUID_GLASS_LIB_DIR")


_lib = _load()
_lib.lg_bake.restype = ctypes.c_void_p
_lib.lg_bake.argtypes = [ctypes.c_double] * 3 + [ctypes.POINTER(ctypes.c_float), ctypes.c_uint32]
for _n, _r in (("lg_width", ctypes.c_uint32), ("lg_height", ctypes.c_uint32), ("lg_scale", ctypes.c_double),
               ("lg_disp", ctypes.c_void_p), ("lg_spec", ctypes.c_void_p), ("lg_shade", ctypes.c_void_p)):
    getattr(_lib, _n).restype = _r
    getattr(_lib, _n).argtypes = [ctypes.c_void_p]
_lib.lg_free.argtypes = [ctypes.c_void_p]


@dataclass
class Maps:
    w: int
    h: int
    scale: float
    disp: bytes
    spec: bytes
    shade: bytes


def bake(w, h, radius, **params):
    unknown = set(params) - set(KEYS)
    if unknown:
        raise TypeError(f"unknown parameters: {sorted(unknown)}")
    vals = (ctypes.c_float * len(KEYS))(*[float(params.get(k, DEFAULTS[k])) for k in KEYS])
    b = _lib.lg_bake(float(w), float(h), float(radius), vals, len(KEYS))
    try:
        W, H = _lib.lg_width(b), _lib.lg_height(b)
        n = W * H * 4
        grab = lambda ptr: ctypes.string_at(ptr, n)
        return Maps(W, H, _lib.lg_scale(b), grab(_lib.lg_disp(b)), grab(_lib.lg_spec(b)), grab(_lib.lg_shade(b)))
    finally:
        _lib.lg_free(b)


if __name__ == "__main__":
    m = bake(300, 190, 34, ior=1.7, bezel=40, thickness=60)
    mid = (m.h // 2) * m.w + 3
    print(f"{m.w}x{m.h} scale={m.scale:.3f}  left-edge pixel disp=({m.disp[mid*4]},{m.disp[mid*4+1]}) spec_alpha={m.spec[mid*4+3]}")
