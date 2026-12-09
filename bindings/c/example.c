/* cc example.c -I../../rust/include -L../../rust/target/release -lliquid_glass_core -o example && LD_LIBRARY_PATH=../../rust/target/release ./example */
#include <stdio.h>
#include "liquid_glass.h"
int main(void) {
    LgBake* b = lg_bake(300, 190, 34, NULL, 0);   /* NULL = default parameters */
    printf("%ux%u scale=%.3f disp[0]=%u spec_alpha(edge)=%u\n", lg_width(b), lg_height(b), lg_scale(b),
           lg_disp(b)[0], lg_spec(b)[(95 * 300 + 3) * 4 + 3]);
    lg_free(b);
    return 0;
}
