/*
 * ESpheraVision offline test: angular spacing of the scan grid.
 *
 * The core scans a fixed grid (SAF geosphere icosahedral grid, frequency 9,
 * 812 points). This prints the nearest-neighbour spacing and the worst-case
 * distance from any direction to its nearest grid point, which is the largest
 * error that grid snapping alone can add to a peak position.
 *
 * Recorded 21 Dec 2026: spacing 6.0 to 8.4 deg (mean 7.3), worst case 4.8 deg.
 * The roadmap pass mark is 5 deg, so the stock grid is kept for Phase 0 only
 * and a finer grid is planned from Phase 2. Update GRID_FREQ and the expected
 * values here when the grid changes.
 */
#include <stdio.h>
#include <stdlib.h>
#include <math.h>
#include "saf.h"

#define D2R (3.14159265358979f / 180.0f)

static void unit(float azi, float ele, float v[3])
{
    v[0] = cosf(ele*D2R)*cosf(azi*D2R);
    v[1] = cosf(ele*D2R)*sinf(azi*D2R);
    v[2] = sinf(ele*D2R);
}

int main(void)
{
    const int freq = 9;
    const float* dirs = (const float*)__HANDLES_geosphere_ico_dirs_deg[freq];
    int n = __geosphere_ico_nPoints[freq], i, j, k;
    float (*p)[3] = malloc((size_t)n * sizeof *p);
    for (i = 0; i < n; i++) unit(dirs[i*2], dirs[i*2+1], p[i]);

    float nnMin = 1e9f, nnMax = 0.0f, nnSum = 0.0f;
    for (i = 0; i < n; i++) {
        float best = -2.0f;
        for (j = 0; j < n; j++) {
            if (i == j) continue;
            float c = p[i][0]*p[j][0] + p[i][1]*p[j][1] + p[i][2]*p[j][2];
            if (c > best) best = c;
        }
        float a = acosf(best > 1.0f ? 1.0f : best) / D2R;
        if (a < nnMin) nnMin = a;
        if (a > nnMax) nnMax = a;
        nnSum += a;
    }

    /* worst-case distance to the nearest grid point, 200k random directions */
    float worst = 0.0f;
    srand(1);
    for (k = 0; k < 200000; k++) {
        float z = 2.0f * ((float)rand() / (float)RAND_MAX) - 1.0f;
        float a = 360.0f * ((float)rand() / (float)RAND_MAX) - 180.0f;
        float v[3]; unit(a, asinf(z) / D2R, v);
        float best = -2.0f;
        for (j = 0; j < n; j++) {
            float c = v[0]*p[j][0] + v[1]*p[j][1] + v[2]*p[j][2];
            if (c > best) best = c;
        }
        float d = acosf(best > 1.0f ? 1.0f : best) / D2R;
        if (d > worst) worst = d;
    }

    printf("scan grid points: %d\n", n);
    printf("nearest-neighbour spacing: min %.1f, mean %.1f, max %.1f deg\n", nnMin, nnSum / (float)n, nnMax);
    printf("worst-case distance to nearest grid point: %.1f deg\n", worst);
    free(p);

    /* Phase 0 baseline: stock PowerMap grid */
    int ok = (n == 812) && (worst > 4.0f) && (worst < 5.5f);
    printf("%s\n", ok ? "PASS (matches the stock PowerMap grid)" : "FAIL (grid differs from the recorded baseline)");
    return ok ? 0 : 1;
}
