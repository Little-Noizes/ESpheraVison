/*
 * ESpheraVision offline test: the scale of the display map (roadmap Phase 2a).
 * No ZM-1, camera or Reaper needed. Runs on Linux and in CI.
 *
 * The core hands out a 0..1 map. esv_map_scale_get() reads the lowest and highest
 * values behind it (core/esv_map_scale.h). The Quest view uses them to tell sound
 * above the background from the background. This test shows that the numbers mean
 * what that use needs:
 *
 *   1. the scale is given, is the right way up, and belongs to the map handed out;
 *   2. it follows the level: twice the sound pressure gives 4 times the value
 *      (+6.02 dB), for PWD and for MVDR;
 *   3. it adds up the way powers do: a source with the same pressure as an even
 *      background from all round reads 17 times the background in its own
 *      direction (+12.3 dB), which is what a 3rd order beam should give
 *      (1 + 16, the 16 being the beam's gain over sound from all round);
 *   4. away from the source the value stays near the background.
 *
 * Exit code 0 if every check passes. See tests/README.md.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "esv_powermap.h"
#include "esv_map_scale.h"
#include "saf.h"

#define FS       48000
#define ORDER    3
#define NSH      16
#define NFRAMES  260      /* about 1.4 s at 48 kHz */
#define SETTLE   60       /* frames left out of the averages while the smoothing settles */

static int nChecks = 0, nBad = 0;

static void check(int cond, const char* label, double got, const char* unit)
{
    nChecks++;
    if (!cond) nBad++;
    printf("  %s  %-78s %10.4g %s\n", cond ? "PASS" : "FAIL", label, got, unit);
}

/* repeatable noise, the same on every platform */
static unsigned int lcg_state = 1u;
static void lcg_seed(unsigned int s) { lcg_state = s; }
static float lcg_uniform(void)
{
    lcg_state = lcg_state * 1664525u + 1013904223u;
    return ((float)(lcg_state >> 8) / 16777216.0f) * 2.0f - 1.0f;      /* -1..1 */
}

static float angdiff(float a1, float e1, float a2, float e2)
{
    const float d = 3.14159265358979f / 180.0f;
    float c = sinf(e1*d)*sinf(e2*d) + cosf(e1*d)*cosf(e2*d)*cosf((a1-a2)*d);
    if (c > 1.0f) c = 1.0f;
    if (c < -1.0f) c = -1.0f;
    return acosf(c) / d;
}

typedef struct {
    int    ok;            /* a scale was given on every frame used */
    int    wrongRefused;  /* asking with another map pointer was refused */
    int    upright;       /* max >= min >= 0 on every frame used */
    double atSource;      /* mean map value in the source direction */
    double atFar;         /* mean map value 90 degrees or more from the source */
    double top;           /* mean of the scale's highest value */
    double peakCell;      /* mean of the 0..1 cell in the source direction */
} result;

/*
 * Runs the core on: a plane wave of white noise from (azi, ele) with amplitude srcAmp,
 * plus an even background from all round with amplitude bgAmp per N3D channel
 * (in N3D an even sound field has the same, independent, signal in every channel).
 */
static result run(int mode, float azi, float ele, float srcAmp, float bgAmp, unsigned int seed)
{
    result r;
    void* h = NULL;
    int frameSize = powermap_getFrameSize();
    float dir[2];
    float Y[NSH], sn3d[NSH];
    float** in = (float**)malloc(NSH * sizeof(float*));
    float *grid = NULL, *pmap = NULL;
    int nDirs = 0, width = 0, hfov = 0, ar = 0, ready = 0;
    int ch, n, f, i, used = 0, iSrc = -1;
    float best = 1e9f;
    float dummy = 0.0f;

    memset(&r, 0, sizeof(r));
    r.ok = 1; r.upright = 1; r.wrongRefused = 1;
    dir[0] = azi; dir[1] = ele;
    getRSH(ORDER, dir, 1, Y);                                  /* N3D weights of the source */
    for (ch = 0; ch < NSH; ch++) {
        int order_n = (int)floorf(sqrtf((float)ch));
        sn3d[ch] = 1.0f / sqrtf(2.0f * (float)order_n + 1.0f); /* N3D to SN3D, as the ZYLIA plug-in sends */
        in[ch] = (float*)calloc((size_t)frameSize, sizeof(float));
    }

    powermap_create(&h);
    powermap_init(h, (float)FS);
    powermap_setMasterOrder(h, SH_ORDER_THIRD);
    powermap_setChOrder(h, CH_ACN);
    powermap_setNormType(h, NORM_SN3D);
    powermap_setPowermapMode(h, mode);
    powermap_setSourcePreset(h, MIC_PRESET_IDEAL);             /* 3rd order in every band */
    powermap_setDispFOV(h, HFOV_360);
    powermap_setAspectRatio(h, ASPECT_RATIO_2_1);
    powermap_setCovAvgCoeff(h, 0.9f);
    powermap_initCodec(h);

    lcg_seed(seed);
    for (f = 0; f < NFRAMES; f++) {
        float lo = 0.0f, hi = 0.0f;
        for (n = 0; n < frameSize; n++) {
            float s = srcAmp * lcg_uniform();
            for (ch = 0; ch < NSH; ch++)
                in[ch][n] = (s * Y[ch] + bgAmp * lcg_uniform()) * sn3d[ch];
        }
        powermap_requestPmapUpdate(h);
        powermap_analysis(h, (const float* const*)in, NSH, frameSize, 1);
        ready = powermap_getPmap(h, &grid, &pmap, &nDirs, &width, &hfov, &ar);
        if (!ready || f < SETTLE)
            continue;

        if (iSrc < 0)                                           /* the map cell nearest the source */
            for (i = 0; i < nDirs; i++) {
                float d = angdiff(azi, ele, grid[i*2], grid[i*2 + 1]);
                if (d < best) { best = d; iSrc = i; }
            }

        if (esv_map_scale_get(h, pmap, &lo, &hi) != 1) { r.ok = 0; continue; }
        if (esv_map_scale_get(h, &dummy, &lo, &hi) != 0) r.wrongRefused = 0;
        if (esv_map_scale_get(h, pmap, &lo, &hi) != 1) { r.ok = 0; continue; }
        if (!(hi >= lo) || !(lo >= 0.0f)) r.upright = 0;

        {
            /* not "far": the Windows headers define that word */
            double away = 0.0; int nAway = 0;
            for (i = 0; i < nDirs; i += 7)
                if (angdiff(azi, ele, grid[i*2], grid[i*2 + 1]) >= 90.0f) { away += lo + pmap[i] * (hi - lo); nAway++; }
            r.atFar += nAway ? away / nAway : 0.0;
        }
        r.atSource += lo + pmap[iSrc] * (hi - lo);
        r.peakCell += pmap[iSrc];
        r.top += hi;
        used++;
    }
    if (used > 0) { r.atSource /= used; r.atFar /= used; r.top /= used; r.peakCell /= used; }
    else r.ok = 0;

    powermap_destroy(&h);
    for (ch = 0; ch < NSH; ch++) free(in[ch]);
    free(in);
    return r;
}

static double dB(double ratio) { return 10.0 * log10(ratio); }

int main(void)
{
    const float AZ = 30.0f, EL = 20.0f;
    result a, b, bg, both, weak, m1, m2;

    printf("frame size %d, %d frames, the first %d left out\n", powermap_getFrameSize(), NFRAMES, SETTLE);

    printf("PWD, one source: the scale is given and follows the level\n"); fflush(stdout);
    a = run(PM_MODE_PWD, AZ, EL, 0.05f, 0.0f, 11u);
    b = run(PM_MODE_PWD, AZ, EL, 0.10f, 0.0f, 11u);
    check(a.ok && b.ok, "a scale is given with every map", (double)(a.ok && b.ok), "");
    check(a.wrongRefused, "asking with a different map pointer is refused", (double)a.wrongRefused, "");
    check(a.upright && b.upright, "highest >= lowest >= 0", (double)(a.upright && b.upright), "");
    check(a.peakCell > 0.97, "the cell in the source direction is the top of the 0..1 map", a.peakCell, "");
    check(fabs(dB(b.top / a.top) - 6.0206) < 0.05, "twice the sound pressure reads +6.02 dB at the top of the scale", dB(b.top / a.top), "dB");
    check(fabs(dB(b.atSource / a.atSource) - 6.0206) < 0.05, "and +6.02 dB in the source direction", dB(b.atSource / a.atSource), "dB");

    printf("PWD, source against an even background from all round\n"); fflush(stdout);
    bg   = run(PM_MODE_PWD, AZ, EL, 0.00f, 0.05f, 23u);
    both = run(PM_MODE_PWD, AZ, EL, 0.05f, 0.05f, 23u);
    weak = run(PM_MODE_PWD, AZ, EL, 0.0125f, 0.05f, 23u);
    check(bg.ok && both.ok && weak.ok, "a scale is given with every map", (double)(bg.ok && both.ok && weak.ok), "");
    check(fabs(dB(bg.atSource / bg.atFar)) < 1.0, "background alone reads the same in every direction, within 1 dB", dB(bg.atSource / bg.atFar), "dB");
    check(fabs(dB(both.atSource / bg.atSource) - dB(17.0)) < 1.0,
          "source as loud as the background: +12.3 dB over the background in its direction, within 1 dB", dB(both.atSource / bg.atSource), "dB");
    check(fabs(dB(weak.atSource / bg.atSource) - dB(2.0)) < 1.0,
          "source 12 dB quieter than that: +3.0 dB over the background, within 1 dB", dB(weak.atSource / bg.atSource), "dB");
    check(dB(both.atFar / bg.atFar) < 4.0, "90 degrees and more from the source the reading stays within 4 dB of the background", dB(both.atFar / bg.atFar), "dB");

    printf("MVDR, one source: the scale follows the level too\n"); fflush(stdout);
    m1 = run(PM_MODE_MVDR, AZ, EL, 0.05f, 0.005f, 37u);
    m2 = run(PM_MODE_MVDR, AZ, EL, 0.10f, 0.010f, 37u);
    check(m1.ok && m2.ok && m1.upright && m2.upright, "a scale is given with every map, the right way up", (double)(m1.ok && m2.ok), "");
    check(fabs(dB(m2.atSource / m1.atSource) - 6.0206) < 0.1, "twice the sound pressure reads +6.02 dB in the source direction", dB(m2.atSource / m1.atSource), "dB");

    printf("\n%d of %d checks passed\n", nChecks - nBad, nChecks);
    return nBad == 0 ? 0 : 1;
}
