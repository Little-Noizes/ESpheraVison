/*
 * ESpheraVision map stream (roadmap Phase 6a, Step 2). See esv_stream.h.
 * Written for E-LAB, 26 Dec 2026. GPL v3 or later.
 */
#ifndef _CRT_SECURE_NO_WARNINGS
# define _CRT_SECURE_NO_WARNINGS   /* getenv */
#endif

#include "esv_stream.h"

#include <stdlib.h>
#include <string.h>
#include <time.h>

#ifdef _WIN32
# ifndef WIN32_LEAN_AND_MEAN
#  define WIN32_LEAN_AND_MEAN
# endif
# include <winsock2.h>
# include <ws2tcpip.h>
# include <windows.h>
  typedef SOCKET esv_socket;
# define ESV_BAD_SOCKET INVALID_SOCKET
# ifndef SIO_UDP_CONNRESET
#  define SIO_UDP_CONNRESET _WSAIOW(IOC_VENDOR, 12)
# endif
#else
# include <unistd.h>
# include <fcntl.h>
# include <sys/types.h>
# include <sys/socket.h>
# include <netinet/in.h>
# include <arpa/inet.h>
  typedef int esv_socket;
# define ESV_BAD_SOCKET (-1)
#endif

struct esv_stream {
    esv_socket sock;
    int port;                 /* 0 = switched off */
    unsigned int frames;
    unsigned int sourceId;
    struct sockaddr_in dest;
    unsigned char* buf;
    size_t bufBytes;
};

/* ------------------------------------------------------------------ packet */

static void put_u16(unsigned char* p, unsigned int v)
{
    p[0] = (unsigned char)(v & 0xffu);
    p[1] = (unsigned char)((v >> 8) & 0xffu);
}

static void put_u32(unsigned char* p, unsigned int v)
{
    p[0] = (unsigned char)(v & 0xffu);
    p[1] = (unsigned char)((v >> 8) & 0xffu);
    p[2] = (unsigned char)((v >> 16) & 0xffu);
    p[3] = (unsigned char)((v >> 24) & 0xffu);
}

static void put_f32(unsigned char* p, float f)
{
    unsigned int v;
    memcpy(&v, &f, 4);        /* IEEE 754 single on every platform we build for */
    put_u32(p, v);
}

size_t esv_stream_build_packet(unsigned char* buf, size_t bufBytes,
                               const float* map, int width, int height,
                               float hfovDeg, float vfovDeg,
                               int mapMode, unsigned int frameCounter, unsigned int sourceId,
                               const float* scale)
{
    size_t cells, total, i;
    unsigned char* out;
    int hasScale = 0;

    if (buf == NULL || map == NULL || width <= 0 || height <= 0 || width > 65535 || height > 65535)
        return 0;
    cells = (size_t)width * (size_t)height;
    if (cells > ESV_STREAM_MAX_CELLS)
        return 0;
    total = ESV_STREAM_HEADER_BYTES + cells;
    if (bufBytes < total)
        return 0;

    memcpy(buf, "ESVM", 4);
    put_u16(buf + 4, ESV_STREAM_VERSION);
    put_u16(buf + 6, ESV_STREAM_HEADER_BYTES);
    put_u32(buf + 8, frameCounter);
    put_u16(buf + 12, (unsigned int)width);
    put_u16(buf + 14, (unsigned int)height);
    put_f32(buf + 16, hfovDeg);
    put_f32(buf + 20, vfovDeg);
    buf[24] = ESV_STREAM_ENCODING_U8;
    buf[25] = (unsigned char)((mapMode >= 0 && mapMode <= 255) ? mapMode : 0);
    put_u16(buf + 26, sourceId & 0xffffu);
    put_u32(buf + 28, (unsigned int)cells);

    /* the scale: only if both numbers are finite and the right way up */
    if (scale != NULL) {
        const float lo = scale[0], hi = scale[1];
        hasScale = (lo == lo) && (hi == hi) && (lo - lo == 0.0f) && (hi - hi == 0.0f) && (hi >= lo);
    }
    put_f32(buf + 32, hasScale ? scale[0] : 0.0f);
    put_f32(buf + 36, hasScale ? scale[1] : 0.0f);
    put_u32(buf + 40, hasScale ? ESV_STREAM_FLAG_SCALE : 0u);
    put_u32(buf + 44, 0u);

    out = buf + ESV_STREAM_HEADER_BYTES;
    for (i = 0; i < cells; i++) {
        float v = map[i];
        if (!(v > 0.0f)) v = 0.0f;          /* also catches a value that is not a number */
        if (v > 1.0f) v = 1.0f;
        out[i] = (unsigned char)(v * 255.0f + 0.5f);
    }
    return total;
}

/* ------------------------------------------------------------------ socket */

#ifdef _WIN32
/*
 * Windows networking is started once per process and then left running. It is never shut down
 * from here (no WSACleanup): the plug-in lives inside the host's process, and starting and
 * stopping the process-wide networking state every time a plug-in window opens and closes is
 * not something a guest should do. Windows releases it when the process ends.
 * State: 0 = not tried yet, 1 = started, 2 = another thread is starting it, -1 = failed.
 */
static volatile LONG g_winsock = 0;

static int ensure_winsock(void)
{
    LONG state = InterlockedCompareExchange(&g_winsock, 2, 0);
    if (state == 0) {
        WSADATA wsa;
        int ok = (WSAStartup(MAKEWORD(2, 2), &wsa) == 0);
        InterlockedExchange(&g_winsock, ok ? 1 : -1);
        return ok;
    }
    while (state == 2) {
        Sleep(1);
        state = g_winsock;
    }
    return state == 1;
}
#endif

static void close_socket(esv_stream* s)
{
    if (s->sock != ESV_BAD_SOCKET) {
#ifdef _WIN32
        closesocket(s->sock);
#else
        close(s->sock);
#endif
        s->sock = ESV_BAD_SOCKET;
    }
}

static void open_socket(esv_stream* s)
{
    esv_socket sock;

    if (s->port <= 0)
        return;
#ifdef _WIN32
    if (!ensure_winsock())
        return;
#endif
    sock = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
    if (sock == ESV_BAD_SOCKET)
        return;
#ifdef _WIN32
    {
        u_long nonBlocking = 1;
        BOOL reportReset = FALSE;
        DWORD ignored = 0;
        ioctlsocket(sock, FIONBIO, &nonBlocking);
        /* Without this, Windows reports "connection reset" on the socket after a
         * packet was sent to a port where nothing is listening. */
        WSAIoctl(sock, SIO_UDP_CONNRESET, &reportReset, sizeof(reportReset), NULL, 0, &ignored, NULL, NULL);
    }
#else
    {
        int flags = fcntl(sock, F_GETFL, 0);
        if (flags >= 0)
            fcntl(sock, F_SETFL, flags | O_NONBLOCK);
    }
#endif
    s->sock = sock;
}

esv_stream* esv_stream_create(int port)
{
    esv_stream* s = (esv_stream*)calloc(1, sizeof(esv_stream));
    if (s == NULL)
        return NULL;
    s->sock = ESV_BAD_SOCKET;

    if (port <= 0) {
        const char* env = getenv("ESV_STREAM_PORT");
        port = ESV_STREAM_DEFAULT_PORT;
        if (env != NULL && env[0] != '\0') {
            int v = atoi(env);
            port = (v > 0 && v <= 65535) ? v : 0;   /* "0" or anything unreadable switches the stream off */
        }
    }
    if (port > 65535)
        port = 0;
    s->port = port;

    /* An id that differs between plug-in instances. It need not be unpredictable. */
    s->sourceId = (unsigned int)(((size_t)s >> 4) ^ (size_t)time(NULL) ^ ((size_t)clock() << 7)) & 0xffffu;
    if (s->sourceId == 0)
        s->sourceId = 1;

    memset(&s->dest, 0, sizeof(s->dest));
    s->dest.sin_family = AF_INET;
    s->dest.sin_port = htons((unsigned short)port);
    s->dest.sin_addr.s_addr = htonl(0x7f000001u);   /* 127.0.0.1 */

    s->bufBytes = ESV_STREAM_HEADER_BYTES + ESV_STREAM_MAX_CELLS;
    s->buf = (unsigned char*)malloc(s->bufBytes);
    if (s->buf == NULL) {
        free(s);
        return NULL;
    }
    open_socket(s);
    return s;
}

void esv_stream_destroy(esv_stream* s)
{
    if (s == NULL)
        return;
    close_socket(s);
    free(s->buf);
    free(s);
}

int esv_stream_send_map(esv_stream* s, const float* map, int width, int height,
                        float hfovDeg, float vfovDeg, int mapMode, const float* scale)
{
    size_t n;
    int sent;

    if (s == NULL || s->port <= 0)
        return 0;
    if (s->sock == ESV_BAD_SOCKET) {
        open_socket(s);
        if (s->sock == ESV_BAD_SOCKET)
            return -1;
    }
    n = esv_stream_build_packet(s->buf, s->bufBytes, map, width, height, hfovDeg, vfovDeg,
                                mapMode, s->frames + 1, s->sourceId, scale);
    if (n == 0)
        return 0;
    sent = (int)sendto(s->sock, (const char*)s->buf, (int)n, 0,
                       (const struct sockaddr*)&s->dest, (int)sizeof(s->dest));
    if (sent < 0) {
        close_socket(s);      /* start clean on the next call */
        return -1;
    }
    s->frames++;
    return sent;
}

int esv_stream_port(const esv_stream* s)
{
    return s != NULL ? s->port : 0;
}

unsigned int esv_stream_frames_sent(const esv_stream* s)
{
    return s != NULL ? s->frames : 0;
}
