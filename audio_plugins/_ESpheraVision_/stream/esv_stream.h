/*
 * ESpheraVision map stream (roadmap Phase 6a, Step 2).
 *
 * Sends the finished display map to a program on the same computer, one UDP
 * datagram per map, so that the Quest helper (quest/helper) can pass it on to
 * the headset. Written for E-LAB, 26 Dec 2026. GPL v3 or later.
 *
 * Design rules
 *   - Local only. Packets go to 127.0.0.1. Nothing leaves the computer from here.
 *   - Never blocks and never fails loudly. If nothing is listening, the packets
 *     are dropped by the operating system and the plug-in carries on.
 *   - Not called from the audio thread. The plug-in window's timer calls it.
 *   - Leaves the host's process as it found it, with one exception on Windows: networking is
 *     started once (WSAStartup) and never shut down from here.
 *   - No JUCE and no SAF, so the offline tests can build it on Linux and Windows.
 *
 * Packet, version 1. All numbers little-endian. 32-byte header, then the map.
 *
 *   offset size type     field
 *        0    4 char[4]  "ESVM"
 *        4    2 uint16   version (1)
 *        6    2 uint16   header size in bytes (32)
 *        8    4 uint32   frame counter, starts at 1, per stream object
 *       12    2 uint16   width  (map columns)
 *       14    2 uint16   height (map rows)
 *       16    4 float32  horizontal field of view, degrees (360 for the full sphere)
 *       20    4 float32  vertical field of view, degrees (180 for the full sphere)
 *       24    1 uint8    encoding (1 = one byte per cell, 0..255 for map values 0..1)
 *       25    1 uint8    map mode (the plug-in's own number for PWD, MVDR and so on, 0 = not given)
 *       26    2 uint16   source id (random per stream object, tells two plug-in instances apart)
 *       28    4 uint32   payload size in bytes (width x height)
 *       32    .          payload
 *
 * Payload layout (the same as the plug-in's display map):
 *   cell (row, col) is at index row * width + col
 *   col 0  is azimuth  -hfov/2, and azimuth rises with col  (positive = the mic's left)
 *   row 0  is elevation -vfov/2, and elevation rises with row (positive = up)
 *   so cell (row, col) is the direction
 *       azimuth   = -hfov/2 + col * hfov / width
 *       elevation = -vfov/2 + row * vfov / height
 */
#ifndef ESV_STREAM_H
#define ESV_STREAM_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

#define ESV_STREAM_VERSION        1
#define ESV_STREAM_HEADER_BYTES   32
#define ESV_STREAM_DEFAULT_PORT   28500
#define ESV_STREAM_MAX_CELLS      60000   /* keeps one map inside one UDP datagram */
#define ESV_STREAM_ENCODING_U8    1

typedef struct esv_stream esv_stream;

/*
 * Fills buf with one packet. Returns the packet size in bytes, or 0 if the map
 * does not fit (bad size, or bufBytes too small). Values are clamped to 0..1,
 * and a value that is not a number is sent as 0.
 */
size_t esv_stream_build_packet(unsigned char* buf, size_t bufBytes,
                               const float* map, int width, int height,
                               float hfovDeg, float vfovDeg,
                               int mapMode, unsigned int frameCounter, unsigned int sourceId);

/*
 * Opens a stream to 127.0.0.1 on the given port.
 *   port > 0  : use that port
 *   port == 0 : use the environment variable ESV_STREAM_PORT if it is set, otherwise
 *               ESV_STREAM_DEFAULT_PORT. ESV_STREAM_PORT=0 switches the stream off.
 * Returns NULL only if memory runs out. A stream that is switched off, or whose
 * socket could not be opened, is still returned: sending on it does nothing.
 */
esv_stream* esv_stream_create(int port);

/* Closes the stream. Safe to call with NULL. */
void esv_stream_destroy(esv_stream* s);

/*
 * Sends one map. Returns the number of bytes handed to the operating system,
 * 0 if nothing was sent (stream off, map too large), or -1 if the send failed.
 * A failed send is retried with a fresh socket on the next call.
 */
int esv_stream_send_map(esv_stream* s, const float* map, int width, int height,
                        float hfovDeg, float vfovDeg, int mapMode);

/* The port in use, or 0 if the stream is switched off. */
int esv_stream_port(const esv_stream* s);

/* Maps sent since the stream was opened. */
unsigned int esv_stream_frames_sent(const esv_stream* s);

#ifdef __cplusplus
}
#endif

#endif /* ESV_STREAM_H */
