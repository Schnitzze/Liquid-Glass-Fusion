/* liquid_glass.h — C ABI of liquid-glass-core (MIT). Link against libliquid_glass_core.{so,dylib,dll,a}.
 * Usable from C, C++, Python (ctypes/cffi), Go (cgo), C# (P/Invoke), Zig, Swift, Java (Panama), Lua, ...
 *
 * Parameter order for lg_bake (all float32), identical to the JS engine's names:
 *  0 ior  1 thickness  2 bezel  3 base  4 refr  5 profile(0 squircle,1 circle,2 lip)  6 cornerN  7 lightAngle
 *  8 shadowR  9 glareR  10 rimW  11 rimI  12 rimFar  13 glareConv  14 glareFar  15 glareI  16 fresnel
 *  17 contact  18 shadowA  19 noInvert(0/1)
 * Pass NULL for defaults. Maps are RGBA8, w*h*4 bytes each, owned by the handle until lg_free().
 */
#ifndef LIQUID_GLASS_H
#define LIQUID_GLASS_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct LgBake LgBake;
LgBake*        lg_bake(double w, double h, double radius, const float* params, uint32_t n_params);
uint32_t       lg_width(const LgBake*);
uint32_t       lg_height(const LgBake*);
double         lg_scale(const LgBake*);   /* feDisplacementMap scale */
const uint8_t* lg_disp(const LgBake*);    /* R,G = x,y offset (128 = none), B=128, A=255 */
const uint8_t* lg_spec(const LgBake*);    /* white, alpha = rim + glare + Fresnel */
const uint8_t* lg_shade(const LgBake*);   /* black, alpha = contact shade */
void           lg_free(LgBake*);
uint32_t       lg_param_count(void);      /* 20 */
uint32_t       lg_version(void);          /* major*10000 + minor*100 + patch */
#ifdef __cplusplus
}
#endif
#endif
