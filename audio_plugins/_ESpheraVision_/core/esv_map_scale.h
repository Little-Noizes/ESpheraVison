/*
 * ESpheraVision: the scale of the display map (roadmap Phase 2a).
 * Written for E-LAB, 26 Dec 2026. GPL v3 or later.
 *
 * The core hands out its display map as numbers from 0 to 1. For every map it
 * subtracts the lowest value and divides by the range (esv_powermap.c,
 * "normalise the powermap to 0..1"), and it keeps the lowest and highest value
 * it used. This file reads those two numbers, so that a map cell can be turned
 * back into the value the beamformer produced:
 *
 *     value = minVal + cell * (maxVal - minVal)
 *
 * What the value means
 *   PWD, MVDR      : a power. It is proportional to the square of the sound
 *                    pressure arriving from that direction, in the plug-in's
 *                    own units. It is NOT calibrated to pascals. Two values
 *                    can be compared in decibels as 10*log10(a/b).
 *   MUSIC, Min-Norm: the height of the pseudo-spectrum. It says where a source
 *                    is, not how loud it is. The "log" modes give its logarithm.
 *
 * The four files copied from SAF are not changed (tests/check_core_unmodified.cmake
 * still proves that). This file only reads what they keep.
 */
#ifndef ESV_MAP_SCALE_H
#define ESV_MAP_SCALE_H

#ifdef __cplusplus
extern "C" {
#endif

/*
 * hPm  : the core's handle
 * pmap : the map pointer that powermap_getPmap() has just returned
 *
 * Returns 1 and fills minVal and maxVal if they belong to that map, 0 otherwise
 * (no map yet, the core is being set up again, or the audio thread has moved on
 * to a newer map in the meantime). Call it from the same place as
 * powermap_getPmap(), before powermap_requestPmapUpdate().
 */
int esv_map_scale_get(void* const hPm, const float* pmap, float* minVal, float* maxVal);

#ifdef __cplusplus
}
#endif

#endif /* ESV_MAP_SCALE_H */
