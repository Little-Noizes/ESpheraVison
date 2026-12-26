/*
 * ESpheraVision offline test: the background limit, tried on the real maths (roadmap Phase 2a).
 * No ZM-1, camera or Reaper needed. Runs on Linux and in CI.
 *
 * The Quest page listens to the room for 10 seconds, keeps for every direction the average
 * and the loudest level it saw, and afterwards draws a direction only if it is louder than
 * its loudest background plus 3 dB (quest/stream.js: Background, gateLevels). The page's own
 * tests try that rule on made-up maps. This test tries the same rule on maps that the
 * plug-in's core really makes, with the plug-in's default settings (no covariance averaging,
 * map averaging 0.25) and a map taken about 7 times a second, as the plug-in window does:
 *
 *   - an even background from all round, different noise every time;
 *   - then the same kind of background again: does the rule stay shut?
 *   - then the background plus a source from one direction: does it open, and does the
 *     loudest excess sit on the source?
 *
 * It answers two questions the made-up maps cannot: how much the real map wanders on steady
 * noise, and whether the rule also works in MUSIC, where the map is not a sound level.
 * The averaging over time that the page does (0.25 s, in decibels) is copied here.
 *
 * What it cannot show: a real room. Real background is not even, not steady, and has
 * reflections. That needs the rig.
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

#define FS            48000
#define ORDER         3
#define NSH           16
#define MAP_EVERY     7        /* frames of 1024 samples between maps: 149 ms, about 7 maps a second */
#define LISTEN_MAPS   67       /* 10 seconds */
#define WATCH_MAPS    100      /* 15 seconds */
#define GATE_DB       3.0
#define MIN_CELLS     20
#define SMOOTH_S      0.25

static int nChecks = 0, nBad = 0;

static void check(int cond, const char* label)
{
    nChecks++;
    if (!cond) nBad++;
    printf("    %s  %s\n", cond ? "PASS" : "FAIL", label);
}

static unsigned int lcg_state = 1u;
static float lcg_uniform(void)
{
    lcg_state = lcg_state * 1664525u + 1013904223u;
    return ((float)(lcg_state >> 8) / 16777216.0f) * 2.0f - 1.0f;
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
    void*   h;
    float** in;
    float   Y[NSH], sn3d[NSH];
    int     frameSize;
    int     nDirs;
    float*  grid;          /* owned by the core */
    double* logAvg;        /* the page's running average, in the logarithm */
    float*  level;         /* = exp(logAvg): what the rule looks at */
    int     haveAvg;
} rig;

static void rig_open(rig* r, int mode, int preset, float azi, float ele)
{
    float dir[2];
    int ch;
    memset(r, 0, sizeof(*r));
    r->frameSize = powermap_getFrameSize();
    r->in = (float**)malloc(NSH * sizeof(float*));
    dir[0] = azi; dir[1] = ele;
    getRSH(ORDER, dir, 1, r->Y);
    for (ch = 0; ch < NSH; ch++) {
        int order_n = (int)floorf(sqrtf((float)ch));
        r->sn3d[ch] = 1.0f / sqrtf(2.0f * (float)order_n + 1.0f);
        r->in[ch] = (float*)calloc((size_t)r->frameSize, sizeof(float));
    }
    powermap_create(&r->h);
    powermap_init(r->h, (float)FS);
    powermap_setMasterOrder(r->h, SH_ORDER_THIRD);
    powermap_setChOrder(r->h, CH_ACN);
    powermap_setNormType(r->h, NORM_SN3D);
    powermap_setPowermapMode(r->h, mode);
    powermap_setSourcePreset(r->h, preset);
    powermap_setDispFOV(r->h, HFOV_360);
    powermap_setAspectRatio(r->h, ASPECT_RATIO_2_1);
    /* covariance averaging and map averaging are left at the plug-in's defaults */
    powermap_initCodec(r->h);
}

static void rig_close(rig* r)
{
    int ch;
    powermap_destroy(&r->h);
    for (ch = 0; ch < NSH; ch++) free(r->in[ch]);
    free(r->in); free(r->logAvg); free(r->level);
}

/*
 * Runs the core until the next map and updates the page's running average.
 * Returns 1 if a map with a scale came out.
 */
static int rig_next_map(rig* r, float srcAmp, float bgAmp)
{
    float *pmap = NULL, lo = 0.0f, hi = 0.0f;
    int width = 0, hfov = 0, ar = 0, ready = 0, f, n, ch, i;
    const double alpha = 1.0 - exp(-((double)MAP_EVERY * r->frameSize / FS) / SMOOTH_S);

    for (f = 0; f < MAP_EVERY; f++) {
        for (n = 0; n < r->frameSize; n++) {
            float s = srcAmp * lcg_uniform();
            for (ch = 0; ch < NSH; ch++)
                r->in[ch][n] = (s * r->Y[ch] + bgAmp * lcg_uniform()) * r->sn3d[ch];
        }
        if (f == MAP_EVERY - 1)
            powermap_requestPmapUpdate(r->h);
        powermap_analysis(r->h, (const float* const*)r->in, NSH, r->frameSize, 1);
    }
    ready = powermap_getPmap(r->h, &r->grid, &pmap, &r->nDirs, &width, &hfov, &ar);
    if (!ready || esv_map_scale_get(r->h, pmap, &lo, &hi) != 1)
        return 0;
    if (r->logAvg == NULL) {
        r->logAvg = (double*)calloc((size_t)r->nDirs, sizeof(double));
        r->level = (float*)calloc((size_t)r->nDirs, sizeof(float));
    }
    for (i = 0; i < r->nDirs; i++) {
        /* through one byte, as it is sent to the headset */
        int b = (int)(pmap[i] * 255.0f + 0.5f);
        double v = (double)lo + (double)b / 255.0 * ((double)hi - (double)lo);
        double lg = log(v > 1e-30 ? v : 1e-30);
        if (!r->haveAvg) r->logAvg[i] = lg;
        else r->logAvg[i] += alpha * (lg - r->logAvg[i]);
        r->level[i] = (float)exp(r->logAvg[i]);
    }
    r->haveAvg = 1;
    return 1;
}

typedef struct { double falseOpen; double opened; double onSource; double medianOverDb; double wanderDb; } outcome;

static int cmp_double(const void* a, const void* b)
{
    double x = *(const double*)a, y = *(const double*)b;
    return (x > y) - (x < y);
}

/*
 * One whole trial: listen to the background, watch the background, then watch with a source.
 * srcRel = the source's sound pressure relative to the background's (1 = the same).
 */
static outcome trial(int mode, int preset, float srcRel, unsigned int seed)
{
    const float AZ = 30.0f, EL = 20.0f, BG = 0.05f;
    outcome o;
    rig r;
    double *sum, *over;
    float *mx, *limit, *mean;
    int i, k, maps = 0, opens = 0, hits = 0, nOver = 0;
    double wander = 0.0;

    memset(&o, 0, sizeof(o));
    lcg_state = seed;
    rig_open(&r, mode, preset, AZ, EL);
    for (k = 0; k < 15; k++) rig_next_map(&r, 0.0f, BG);          /* let the averages settle */
    r.haveAvg = 0;                                                 /* the page starts its average afresh */
    for (k = 0; k < 7; k++) rig_next_map(&r, 0.0f, BG);           /* the 1 s before listening starts */

    sum = (double*)calloc((size_t)r.nDirs, sizeof(double));
    over = (double*)calloc((size_t)WATCH_MAPS, sizeof(double));
    mx = (float*)calloc((size_t)r.nDirs, sizeof(float));
    limit = (float*)calloc((size_t)r.nDirs, sizeof(float));
    mean = (float*)calloc((size_t)r.nDirs, sizeof(float));

    /* listen */
    for (k = 0; k < LISTEN_MAPS; k++) {
        if (!rig_next_map(&r, 0.0f, BG)) continue;
        for (i = 0; i < r.nDirs; i++) { sum[i] += r.level[i]; if (r.level[i] > mx[i]) mx[i] = r.level[i]; }
        maps++;
    }
    for (i = 0; i < r.nDirs; i++) {
        mean[i] = (float)(sum[i] / (maps > 0 ? maps : 1));
        limit[i] = mx[i] * (float)pow(10.0, GATE_DB / 10.0);
        if (mean[i] > 0.0f) wander += 10.0 * log10((double)mx[i] / (double)mean[i]);
    }
    o.wanderDb = wander / r.nDirs;

    /* watch the background: the rule should stay shut */
    for (k = 0; k < WATCH_MAPS; k++) {
        int above = 0;
        if (!rig_next_map(&r, 0.0f, BG)) continue;
        for (i = 0; i < r.nDirs; i++) if (r.level[i] > limit[i]) above++;
        if (above >= MIN_CELLS) opens++;
    }
    o.falseOpen = (double)opens / WATCH_MAPS;

    /* watch with the source on. The first second is left out: the source has only just started. */
    opens = 0;
    for (k = 0; k < 7; k++) rig_next_map(&r, srcRel * BG, BG);
    for (k = 0; k < WATCH_MAPS; k++) {
        int above = 0, peak = -1;
        float peakX = 0.0f;
        if (!rig_next_map(&r, srcRel * BG, BG)) continue;
        for (i = 0; i < r.nDirs; i++)
            if (r.level[i] > limit[i]) {
                float x = r.level[i] - mean[i];
                above++;
                if (x > peakX) { peakX = x; peak = i; }
            }
        if (above >= MIN_CELLS && peak >= 0) {
            opens++;
            if (angdiff(AZ, EL, r.grid[peak*2], r.grid[peak*2 + 1]) <= 10.0f) hits++;
            over[nOver++] = 10.0 * log10((double)r.level[peak] / (double)(mean[peak] > 0.0f ? mean[peak] : 1e-30f));
        }
    }
    o.opened = (double)opens / WATCH_MAPS;
    o.onSource = opens > 0 ? (double)hits / opens : 0.0;
    if (nOver > 0) { qsort(over, (size_t)nOver, sizeof(double), cmp_double); o.medianOverDb = over[nOver / 2]; }

    free(sum); free(over); free(mx); free(limit); free(mean);
    rig_close(&r);
    return o;
}

int main(void)
{
    /* the source's sound pressure relative to the background's: the same, half, a quarter */
    const float rel[3] = { 1.0f, 0.5f, 0.25f };
    const char* relName[3] = { "as loud as the background", "6 dB quieter", "12 dB quieter" };
    /* what PWD should read over the background in the source's direction: 10*log10(1 + 16*rel^2) */
    struct { const char* name; int mode; int preset; int isLevel; } cases[] = {
        { "PWD, Ideal preset",   PM_MODE_PWD,   MIC_PRESET_IDEAL, 1 },
        { "PWD, Zylia preset",   PM_MODE_PWD,   MIC_PRESET_ZYLIA, 1 },
        { "MVDR, Zylia preset",  PM_MODE_MVDR,  MIC_PRESET_ZYLIA, 1 },
        { "MUSIC, Zylia preset", PM_MODE_MUSIC, MIC_PRESET_ZYLIA, 0 },
    };
    int c, s;
    char label[200];

    printf("Rule: listen %d maps (10 s), limit = loudest background + %.0f dB, at least %d cells over it.\n",
           LISTEN_MAPS, GATE_DB, MIN_CELLS);
    printf("Plug-in defaults for averaging. One map every %d frames. %d maps watched each time.\n\n", MAP_EVERY, WATCH_MAPS);

    for (c = 0; c < (int)(sizeof(cases) / sizeof(cases[0])); c++) {
        printf("%s\n", cases[c].name); fflush(stdout);
        for (s = 0; s < 3; s++) {
            outcome o = trial(cases[c].mode, cases[c].preset, rel[s], 101u + (unsigned int)(c * 10 + s));
            double expectDb = 10.0 * log10(1.0 + 16.0 * rel[s] * rel[s]);
            printf("  source %-26s background wanders %4.1f dB (loudest over average); quiet room opened %5.1f%%; "
                   "with source opened %5.1f%%, on the source %5.1f%%, read %5.1f dB over background",
                   relName[s], o.wanderDb, 100.0 * o.falseOpen, 100.0 * o.opened, 100.0 * o.onSource, o.medianOverDb);
            if (cases[c].preset == MIC_PRESET_IDEAL) printf(" (3rd order beam should read %.1f)", expectDb);
            printf("\n");
            if (s == 0) {
                snprintf(label, sizeof(label), "%s: a quiet room stays shut (opened on 2%% of maps or fewer)", cases[c].name);
                check(o.falseOpen <= 0.02, label);
                snprintf(label, sizeof(label), "%s: a source as loud as the background shows on 95%% of maps or more", cases[c].name);
                check(o.opened >= 0.95, label);
                snprintf(label, sizeof(label), "%s: and the loudest excess is within 10 deg of it on 95%% of those", cases[c].name);
                check(o.onSource >= 0.95, label);
                if (cases[c].preset == MIC_PRESET_IDEAL) {
                    snprintf(label, sizeof(label), "%s: and it reads within 1.5 dB of what a 3rd order beam should", cases[c].name);
                    check(fabs(o.medianOverDb - expectDb) <= 1.5, label);
                }
            }
        }
        printf("\n");
    }

    printf("%d of %d checks passed\n", nChecks - nBad, nChecks);
    return nBad == 0 ? 0 : 1;
}
