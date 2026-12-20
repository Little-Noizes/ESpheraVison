/*
 * ESpheraVision offline test: direction convention and beamformers.
 * No ZM-1, camera or Reaper needed. Runs on Linux and in CI.
 *
 * Feeds a synthetic 3rd order ambiX plane wave (ACN, SN3D, white noise) from a
 * known direction into the plug-in's core (audio_plugins/_ESpheraVision_/core)
 * and checks that the map peak lands on that direction.
 *
 * This is the offline equivalent of the orientation checks in the roadmap
 * (front, mic's right, above, behind). It shows:
 *   1. the core builds and runs against OpenBLAS + LAPACKE (roadmap D5);
 *   2. the direction convention: azimuth positive to the LEFT, so the mic's
 *      right is -90 deg; elevation positive UP;
 *   3. MVDR works, i.e. the SAF LAPACKE fix is in place (patches/README.md).
 *
 * Exit code 0 if every case passes. See tests/README.md.
 */
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include "esv_powermap.h"
#include "saf.h"

#define FS       48000
#define ORDER    3
#define NSH      16
#define NFRAMES  60

static float frand(void) { return 2.0f * ((float)rand() / (float)RAND_MAX) - 1.0f; }

/* great-circle angle between two (azi, ele) directions, degrees */
static float angdiff(float a1, float e1, float a2, float e2)
{
    const float d = 3.14159265358979f / 180.0f;
    float c = sinf(e1*d)*sinf(e2*d) + cosf(e1*d)*cosf(e2*d)*cosf((a1-a2)*d);
    if (c > 1.0f) c = 1.0f;
    if (c < -1.0f) c = -1.0f;
    return acosf(c) / d;
}

static int run_case(const char* name, float azi, float ele, int preset, int mode, float tol)
{
    void* h = NULL;
    int frameSize = powermap_getFrameSize();
    float dir[2] = { azi, ele };
    float Y[NSH];
    float** in = (float**)malloc(NSH * sizeof(float*));
    int ch, n, f, i;

    /* real SH weights for the source direction, N3D, then convert to SN3D */
    getRSH(ORDER, dir, 1, Y);
    for (ch = 0; ch < NSH; ch++) {
        int order_n = (int)floorf(sqrtf((float)ch));
        Y[ch] /= sqrtf(2.0f * (float)order_n + 1.0f);
        in[ch] = (float*)calloc((size_t)frameSize, sizeof(float));
    }

    powermap_create(&h);
    powermap_init(h, (float)FS);
    powermap_setMasterOrder(h, SH_ORDER_THIRD);
    powermap_setChOrder(h, CH_ACN);
    powermap_setNormType(h, NORM_SN3D);
    powermap_setPowermapMode(h, mode);
    powermap_setSourcePreset(h, preset);
    powermap_setDispFOV(h, HFOV_360);
    powermap_setAspectRatio(h, ASPECT_RATIO_2_1);
    powermap_setCovAvgCoeff(h, 0.3f);
    powermap_initCodec(h);

    float *grid = NULL, *pmap = NULL;
    int nDirs = 0, width = 0, hfov = 0, ar = 0, ready = 0;
    for (f = 0; f < NFRAMES; f++) {
        for (n = 0; n < frameSize; n++) {
            float s = 0.1f * frand();
            for (ch = 0; ch < NSH; ch++)
                in[ch][n] = s * Y[ch];
        }
        powermap_requestPmapUpdate(h);
        powermap_analysis(h, (const float* const*)in, NSH, frameSize, 1);
        ready = powermap_getPmap(h, &grid, &pmap, &nDirs, &width, &hfov, &ar);
    }

    int ok = 0;
    if (ready && nDirs > 0) {
        int imax = 0;
        for (i = 1; i < nDirs; i++)
            if (pmap[i] > pmap[imax]) imax = i;
        float pa = grid[imax*2], pe = grid[imax*2 + 1];
        float err = angdiff(azi, ele, pa, pe);
        ok = err <= tol;
        printf("%-22s src (%7.1f,%6.1f)  peak (%7.1f,%6.1f)  err %5.1f deg  %s\n",
               name, azi, ele, pa, pe, err, ok ? "PASS" : "FAIL");
    } else {
        printf("%-22s map not ready  FAIL\n", name);
    }

    powermap_destroy(&h);
    for (ch = 0; ch < NSH; ch++) free(in[ch]);
    free(in);
    return ok;
}

int main(void)
{
    int pass = 0, total = 0;
    struct { const char* n; float a, e; } c[] = {
        { "front",            0.0f,  0.0f },
        { "mic's right",    -90.0f,  0.0f },
        { "mic's left",      90.0f,  0.0f },
        { "behind",         180.0f,  0.0f },
        { "above",            0.0f, 90.0f },
        { "oblique",         30.0f, 20.0f },
    };
    int nC = (int)(sizeof(c) / sizeof(c[0])), i;

    /* Tolerance 5 deg = roadmap pass mark. The stock scan grid is 812 points
     * (about 7 deg apart), so the peak can sit up to about 5 deg off by itself. */
    printf("frame size %d, bands %d\n", powermap_getFrameSize(), powermap_getNumberOfBands());
    printf("--- PWD, Ideal SH preset ---\n"); fflush(stdout);
    for (i = 0; i < nC; i++) { pass += run_case(c[i].n, c[i].a, c[i].e, MIC_PRESET_IDEAL, PM_MODE_PWD, 5.0f); total++; }
    printf("--- PWD, Zylia preset ---\n"); fflush(stdout);
    for (i = 0; i < nC; i++) { pass += run_case(c[i].n, c[i].a, c[i].e, MIC_PRESET_ZYLIA, PM_MODE_PWD, 5.0f); total++; }
    printf("--- MVDR, Zylia preset ---\n"); fflush(stdout);
    for (i = 0; i < nC; i++) { pass += run_case(c[i].n, c[i].a, c[i].e, MIC_PRESET_ZYLIA, PM_MODE_MVDR, 5.0f); total++; }

    printf("\n%d of %d checks passed\n", pass, total);
    return pass == total ? 0 : 1;
}
