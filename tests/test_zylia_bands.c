/*
 * ESpheraVision offline test: "Zylia" mic preset, analysis order per band.
 *
 * Prints the analysis order and map weight the core applies per frequency
 * band for the "Zylia" preset at 48 kHz, 3rd order, and checks them against
 * the values recorded on 21 Dec 2026 (SAF 1.3.5):
 *
 *   below 420 Hz    1st order
 *   420 Hz-1.2 kHz  2nd order
 *   1.2-3.5 kHz     3rd order
 *   3.5-3.7 kHz     2nd order
 *   above 3.7 kHz   weight zero (left out of the map)
 *
 * These are SAF's rough starting values, not ZYLIA data. The test is here so
 * that a change in them (for example after a SAF update) is noticed.
 */
#include <stdio.h>
#include <math.h>
#include "esv_powermap.h"

static int expect_order(float f)
{
    if (f <= 420.0f)  return 1;
    if (f <= 1200.0f) return 2;
    if (f <= 3500.0f) return 3;
    if (f <= 3700.0f) return 2;
    return 1;
}

int main(void)
{
    void* h = NULL;
    float *f = NULL, *eq = NULL;
    int *ord = NULL, n = 0, n2 = 0, i, bad = 0;

    powermap_create(&h);
    powermap_init(h, 48000.0f);
    powermap_setMasterOrder(h, SH_ORDER_THIRD);
    powermap_setSourcePreset(h, MIC_PRESET_ZYLIA);
    powermap_initCodec(h);
    powermap_getAnaOrderHandle(h, &f, &ord, &n);
    powermap_getPowermapEQHandle(h, &f, &eq, &n2);

    int prevOrd = -1; float prevEq = -1.0f;
    for (i = 0; i < n; i++) {
        if (ord[i] != prevOrd || eq[i] != prevEq) {
            printf("from %7.0f Hz: order %d, map weight %.0f\n", f[i], ord[i], eq[i]);
            prevOrd = ord[i]; prevEq = eq[i];
        }
        float expEq = f[i] > 3700.0f ? 0.0f : 1.0f;
        if (ord[i] != expect_order(f[i]) || fabsf(eq[i] - expEq) > 1e-6f) {
            printf("  UNEXPECTED at %.0f Hz: order %d (expected %d), weight %.2f (expected %.0f)\n",
                   f[i], ord[i], expect_order(f[i]), eq[i], expEq);
            bad++;
        }
    }
    printf("last band centre %.0f Hz, %d bands\n", f[n-1], n);
    printf("%s\n", bad == 0 ? "PASS" : "FAIL");
    powermap_destroy(&h);
    return bad == 0 ? 0 : 1;
}
