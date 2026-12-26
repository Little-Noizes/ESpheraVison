/*
 * ESpheraVision: the scale of the display map (roadmap Phase 2a).
 * Written for E-LAB, 26 Dec 2026. GPL v3 or later. See esv_map_scale.h.
 */
#include "esv_map_scale.h"
#include "esv_powermap_internal.h"

int esv_map_scale_get(void* const hPm, const float* pmap, float* minVal, float* maxVal)
{
    powermap_data* pData = (powermap_data*)hPm;
    int ready0, ready1, slot0, slot1, shownSlot;
    float lo, hi;

    if (pData == NULL || pmap == NULL || minVal == NULL || maxVal == NULL)
        return 0;
    if (pData->codecStatus != CODEC_STATUS_INITIALISED)
        return 0;

    /*
     * The audio thread writes these while it makes a map: it sets pmapReady to 0
     * first, writes the map, the two numbers and the slot index, then sets
     * pmapReady to 1. Reading "ready" and the slot before and after the two
     * numbers shows whether a new map was being made in between.
     */
    ready0 = (int)pData->pmapReady;
    slot0  = pData->dispSlotIdx;
    lo     = pData->pmap_grid_minVal;
    hi     = pData->pmap_grid_maxVal;
    ready1 = (int)pData->pmapReady;
    slot1  = pData->dispSlotIdx;

    if (!ready0 || !ready1 || slot0 != slot1)
        return 0;

    /* the numbers must belong to the map the caller is holding */
    shownSlot = slot1 - 1 < 0 ? NUM_DISP_SLOTS - 1 : slot1 - 1;
    if (pData->pmap_grid[shownSlot] != pmap)
        return 0;

    if (!(lo == lo) || !(hi == hi) || !(hi >= lo))        /* not a number, or upside down */
        return 0;
    if (lo - lo != 0.0f || hi - hi != 0.0f)               /* infinite */
        return 0;

    *minVal = lo;
    *maxVal = hi;
    return 1;
}
