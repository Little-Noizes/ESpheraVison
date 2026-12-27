#!/usr/bin/env python3
"""
ESpheraVision Quest helper (roadmap Phase 6a, Step 2).

Runs on the computer that runs Reaper. It does three things:

  1. listens on this computer only (UDP, 127.0.0.1) for the map that the
     ESpheraVision plug-in window sends about seven times a second;
  2. serves the Quest web page over https, which the headset's browser needs
     before it will start see-through mode;
  3. passes each map on to the page over a WebSocket on the same address.

Nothing is recorded and no audio is sent: only the finished map (20,000
numbers, 0 to 255) leaves this computer, and only to browsers that open the
page on the local network.

Run:   python esv_quest_helper.py            (needs: pip install cryptography)
       python esv_quest_helper.py --demo     (made-up moving map, no plug-in needed)
       python esv_quest_helper.py --selftest (checks itself and exits)

The certificate is made by this program on first run and kept in the user's
settings folder. The headset's browser will warn that the connection is not
private: that is expected, choose Advanced and then Proceed.

Written for E-LAB, 26 Dec 2026. GPL v3 or later.
"""
import argparse
import base64
import datetime
import hashlib
import http.server
import ipaddress
import json
import math
import os
import queue
import random
import re
import select
import socket
import ssl
import struct
import sys
import threading
import time
import urllib.parse

VERSION = "0.5.0"

PLUGIN_MAGIC = b"ESVM"          # packet from the plug-in, see stream/esv_stream.h
PLUGIN_HEADER_BYTES = 32            # the shortest header there is (plug-in 0.2.0, no scale)
PLUGIN_HEADER_BYTES_SCALE = 48      # plug-in 0.3.0 and later: with the scale of the map
HELPER_MAGIC = b"ESVH"          # what this program puts in front before passing it on
HELPER_HEADER_BYTES = 24
DEFAULT_UDP_PORT = 28500
DEFAULT_HTTPS_PORT = 8443
DEFAULT_HTTP_PORT = 8080
WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}
NOT_SERVED = ("tests", "node_modules", "helper")     # folders of the page that the headset never needs


def now_ms():
    return time.time() * 1000.0


# What the helper tells the person at the computer goes through a queue and is printed by one
# thread of its own. The threads that pass the map on never wait for the window.
# Why: on Windows, a click inside a console window starts "select" mode, and Windows then holds
# up whatever the program prints until Enter or Esc is pressed. Version 0.3.0 printed straight
# from the thread that takes the plug-in's maps, so one click in the window could stop the map
# reaching the headset while everything looked alive (reported 26 Dec 2026: "No map arriving"
# in the headset with the plug-in running).
_log_queue = queue.Queue(maxsize=500)
_log_thread = None
_log_lock = threading.Lock()


def _log_printer():
    while True:
        line = _log_queue.get()
        try:
            print(line, flush=True)
        except (OSError, ValueError):
            pass                              # no window to print to: nothing to be done about it


def log(text):
    """Queues one line for the window. Never waits: if the window is held up and the queue is full, the oldest line is dropped."""
    global _log_thread
    if _log_thread is None:
        with _log_lock:
            if _log_thread is None:
                _log_thread = threading.Thread(target=_log_printer, name="esv-log", daemon=True)
                _log_thread.start()
    line = time.strftime("%H:%M:%S") + "  " + text
    while True:
        try:
            _log_queue.put_nowait(line)
            return
        except queue.Full:
            try:
                _log_queue.get_nowait()
            except queue.Empty:
                pass


def log_flush(timeout=2.0):
    """Waits, for a short time only, until what has been queued is printed. For the tests and for the end of the program."""
    end = time.monotonic() + timeout
    while not _log_queue.empty() and time.monotonic() < end:
        time.sleep(0.01)


def console_no_pause():
    """
    Windows: switches off the console's "QuickEdit" mode for this window, so a click inside it no
    longer pauses the program. Returns True if it was switched off. Text can still be selected
    from the window's menu (Edit > Mark). Does nothing on other systems, or when there is no console.
    """
    if os.name != "nt":
        return False
    try:
        import ctypes
        kernel32 = ctypes.windll.kernel32
        handle = kernel32.GetStdHandle(-10)                  # the window's input
        mode = ctypes.c_uint32()
        if not kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
            return False
        wanted = (mode.value & ~0x0040) | 0x0080             # QuickEdit off; 0x0080 makes the change take effect
        return bool(kernel32.SetConsoleMode(handle, wanted))
    except Exception:
        return False


# --------------------------------------------------------------------------- packets

def parse_plugin_packet(data):
    """Checks one datagram from the plug-in. Returns a dict, or None if it is not a valid map."""
    if len(data) < PLUGIN_HEADER_BYTES or data[:4] != PLUGIN_MAGIC:
        return None
    version, header_bytes, frame, width, height = struct.unpack_from("<HHIHH", data, 4)
    hfov, vfov = struct.unpack_from("<ff", data, 16)
    encoding, mode, source, payload_bytes = struct.unpack_from("<BBHI", data, 24)
    if version != 1 or header_bytes < PLUGIN_HEADER_BYTES or encoding != 1:
        return None
    if width == 0 or height == 0 or payload_bytes != width * height:
        return None
    if len(data) != header_bytes + payload_bytes:
        return None
    if not (math.isfinite(hfov) and math.isfinite(vfov) and 0 < hfov <= 360 and 0 < vfov <= 180):
        return None
    # The scale (plug-in 0.3.0 and later): the map values that byte 0 and byte 255 stand for.
    # The helper passes the packet on unchanged. It reads the scale only to be able to say
    # whether the plug-in sends one.
    scale = None
    if header_bytes >= PLUGIN_HEADER_BYTES_SCALE:
        lo, hi, flags = struct.unpack_from("<ffI", data, 32)
        if flags & 1 and math.isfinite(lo) and math.isfinite(hi) and hi >= lo:
            scale = (lo, hi)
    return {"frame": frame, "width": width, "height": height, "hfov": hfov, "vfov": vfov,
            "mode": mode, "source": source, "header": header_bytes, "scale": scale}


def build_plugin_packet(values, width, height, hfov=360.0, vfov=180.0, mode=1, frame=1, source=1,
                        scale=None, old_header=False):
    """
    The same packet the plug-in builds (stream/esv_stream.c). values: bytes, or numbers 0..1.
    scale: (lowest, highest) map value behind the 0..1 map, or None if not known.
    old_header: build the 32-byte header that plug-in 0.2.0 sent (no scale).
    """
    if isinstance(values, (bytes, bytearray)):
        payload = bytes(values)
    else:
        out = bytearray(len(values))
        for i, v in enumerate(values):
            if not v > 0.0:                 # also catches a value that is not a number
                v = 0.0
            if v > 1.0:
                v = 1.0
            out[i] = int(v * 255.0 + 0.5)
        payload = bytes(out)
    if len(payload) != width * height:
        raise ValueError("map size does not match width x height")
    head = PLUGIN_MAGIC + struct.pack("<HHIHHffBBHI", 1, PLUGIN_HEADER_BYTES if old_header else PLUGIN_HEADER_BYTES_SCALE,
                                      frame & 0xFFFFFFFF, width, height,
                                      hfov, vfov, 1, mode & 0xFF, source & 0xFFFF, len(payload))
    if not old_header:
        ok = scale is not None and math.isfinite(scale[0]) and math.isfinite(scale[1]) and scale[1] >= scale[0]
        head += struct.pack("<ffII", scale[0] if ok else 0.0, scale[1] if ok else 0.0, 1 if ok else 0, 0)
    return head + payload


def encode_levels(levels):
    """What the plug-in does to its map before sending: stretch it to 0..1. Returns (bytes, (lowest, highest))."""
    lo, hi = min(levels), max(levels)
    k = 255.0 / (hi - lo + 1e-11)
    return bytes(int((v - lo) * k + 0.5) for v in levels), (lo, hi)


def wrap_for_page(packet, received_ms, count):
    """Puts the helper's header in front of a plug-in packet. This is one WebSocket message."""
    return HELPER_MAGIC + struct.pack("<HHdII", 1, HELPER_HEADER_BYTES, received_ms, count & 0xFFFFFFFF, 0) + packet


# --------------------------------------------------------------------------- demo map

class DemoMap:
    """
    A made-up map, for trying the page with no plug-in and for the tests: an even background that
    wanders a little from map to map, plus one source. Same model as demoLevels in quest/stream.js.
    Sent with a scale, the way plug-in 0.3.0 does.
    """
    BACKGROUND = 1e-4            # arbitrary units, like the plug-in's

    def __init__(self, width=200, height=100, seed=1):
        self.width, self.height = width, height
        self.dirs = []
        for row in range(height):
            el = math.radians(-90.0 + row * 180.0 / height)
            for col in range(width):
                az = math.radians(-180.0 + col * 360.0 / width)
                self.dirs.append((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)))
        self.frame = 0
        self.random = random.Random(seed)

    @staticmethod
    def direction_at(t):
        """Hotspot direction in degrees at time t (seconds): az swings +/-25 deg over 16 s, el 5 deg up."""
        return 25.0 * math.sin(2.0 * math.pi * t / 16.0), 5.0

    def levels(self, az, el, source_db=20.0, wander=True):
        """source_db: decibels above the background in the source's own direction. None = no source."""
        a, e = math.radians(az), math.radians(el)
        sx, sy, sz = math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e)
        src = 0.0 if source_db is None else self.BACKGROUND * (10.0 ** (source_db / 10.0) - 1.0)
        wx, wy, wz = [(2.0 * self.random.random() - 1.0) * 0.25 for _ in range(3)] if wander else (0.0, 0.0, 0.0)
        bg = self.BACKGROUND
        out = [0.0] * len(self.dirs)
        for i, (x, y, z) in enumerate(self.dirs):
            v = bg * (1.0 + wx * x + wy * y + wz * z)
            if src > 0.0:
                d = x * sx + y * sy + z * sz
                if d > 0.0:
                    v += src * d ** 12                      # a lobe about 39 deg wide at half height
            out[i] = v
        return out

    def packet(self, t, az_el=None, source_db=20.0, wander=True, old_header=False, mode=1):
        az, el = az_el if az_el is not None else self.direction_at(t)
        cells, scale = encode_levels(self.levels(az, el, source_db, wander))
        self.frame += 1
        return build_plugin_packet(cells, self.width, self.height, frame=self.frame, source=0xDE30, mode=mode,
                                   scale=scale, old_header=old_header)


# --------------------------------------------------------------------------- the hub

class Hub:
    """Holds the newest map and hands it to every connected page."""

    def __init__(self):
        self.cond = threading.Condition()
        self.seq = 0
        self.message = None
        self.last_ms = 0.0
        self.count = 0
        self.rate_times = []
        self.sources = {}
        self.levels = False              # the newest map came with a scale (plug-in 0.3.0 and later)
        self.clients = 0
        self.demo = False

    def publish(self, packet, info, demo=False):
        t = now_ms()
        with self.cond:
            self.count += 1
            self.seq += 1
            self.last_ms = t
            self.demo = demo
            self.levels = info.get("scale") is not None
            self.message = wrap_for_page(packet, t, self.count)
            self.rate_times.append(t)
            while self.rate_times and t - self.rate_times[0] > 2000.0:
                self.rate_times.pop(0)
            self.sources[info["source"]] = t
            for k in [k for k, v in self.sources.items() if t - v > 2000.0]:
                del self.sources[k]
            self.cond.notify_all()

    def wait_newer(self, seq, timeout):
        with self.cond:
            if self.seq == seq:
                self.cond.wait(timeout)
            if self.seq != seq:
                return self.seq, self.message
        return seq, None

    def status(self):
        t = now_ms()
        with self.cond:
            recent = [x for x in self.rate_times if t - x <= 2000.0]
            rate = (len(recent) - 1) * 1000.0 / (recent[-1] - recent[0]) if len(recent) >= 2 and recent[-1] > recent[0] else 0.0
            age = t - self.last_ms if self.count else None
            alive = age is not None and age < 1500.0
            return {"type": "status", "esvHelper": True, "helper": VERSION, "time": t,
                    "mapsReceived": self.count, "mapsPerSecond": round(rate, 2) if alive else 0.0,
                    "lastMapAgeMs": None if age is None else round(age), "pluginAlive": alive,
                    "sources": len([1 for v in self.sources.values() if t - v <= 2000.0]),
                    "demo": bool(self.demo and alive), "levels": bool(self.levels and alive), "pages": self.clients}


# --------------------------------------------------------------------------- WebSocket (RFC 6455, the small part needed)

def ws_accept(key):
    return base64.b64encode(hashlib.sha1((key + WS_GUID).encode("ascii")).digest()).decode("ascii")


def ws_frame(opcode, payload):
    n = len(payload)
    if n < 126:
        head = bytes([0x80 | opcode, n])
    elif n < 65536:
        head = bytes([0x80 | opcode, 126]) + struct.pack(">H", n)
    else:
        head = bytes([0x80 | opcode, 127]) + struct.pack(">Q", n)
    return head + payload


def ws_take_frame(buf):
    """Takes one complete frame off the front of buf (a bytearray). Returns (opcode, payload) or None."""
    if len(buf) < 2:
        return None
    opcode = buf[0] & 0x0F
    masked = buf[1] & 0x80
    n = buf[1] & 0x7F
    pos = 2
    if n == 126:
        if len(buf) < 4:
            return None
        n = struct.unpack_from(">H", buf, 2)[0]
        pos = 4
    elif n == 127:
        if len(buf) < 10:
            return None
        n = struct.unpack_from(">Q", buf, 2)[0]
        pos = 10
    if n > 1 << 20:
        raise ValueError("message from the page is too large")
    need = pos + (4 if masked else 0) + n
    if len(buf) < need:
        return None
    if masked:
        mask = buf[pos:pos + 4]
        pos += 4
        payload = bytes(b ^ mask[i & 3] for i, b in enumerate(buf[pos:pos + n]))
    else:
        payload = bytes(buf[pos:pos + n])
    del buf[:need]
    return opcode, payload


# --------------------------------------------------------------------------- web server

class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ESpheraVisionQuestHelper/" + VERSION
    sys_version = ""
    timeout = 30                    # an idle browser connection is dropped after this many seconds

    def log_message(self, fmt, *args):
        if self.server.helper.verbose:
            log("web  " + (fmt % args))

    # -- plain replies

    def reply(self, code, body, ctype="text/plain; charset=utf-8", extra=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        helper = self.server.helper
        path = urllib.parse.urlsplit(self.path).path
        if path == "/ws":
            return self.websocket()
        if path == "/status.json":
            return self.reply(200, json.dumps(helper.hub.status()), STATIC_TYPES[".json"])
        if path == "/":
            path = "/index.html"
        if path.endswith("/") or "//" in path:
            return self.reply(404, "Not found")
        parts = [p for p in path.split("/") if p]
        if (not parts or any(p.startswith(".") or "\\" in p or ":" in p for p in parts)
                or parts[0] in NOT_SERVED):
            return self.reply(404, "Not found")
        ext = os.path.splitext(parts[-1])[1].lower()
        if ext not in STATIC_TYPES:
            return self.reply(404, "Not found")
        root = os.path.realpath(helper.page_dir)
        full = os.path.realpath(os.path.join(root, *parts))
        if not (full == root or full.startswith(root + os.sep)) or not os.path.isfile(full):
            return self.reply(404, "Not found")
        with open(full, "rb") as f:
            body = f.read()
        if parts == ["index.html"]:
            # Tells the page that it is being served by this program, so it offers the live map.
            body = body.replace(b'<meta charset="utf-8">',
                                b'<meta charset="utf-8">\n<meta name="esv-helper" content="' + VERSION.encode("ascii") + b'">', 1)
        self.reply(200, body, STATIC_TYPES[ext])

    # -- the map stream

    def websocket(self):
        helper = self.server.helper
        key = self.headers.get("Sec-WebSocket-Key")
        if "websocket" not in (self.headers.get("Upgrade") or "").lower() or not key:
            return self.reply(400, "This address is the map stream. Open the page at / instead.")
        origin = self.headers.get("Origin")
        if origin:
            # Only the page served by this program may read the stream, not some other website.
            if urllib.parse.urlsplit(origin).netloc.lower() != (self.headers.get("Host") or "").lower():
                return self.reply(403, "The map stream is only for the page served by this program.")
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", ws_accept(key))
        self.end_headers()
        self.wfile.flush()
        self.close_connection = True

        sock = self.connection
        hub = helper.hub
        who = self.client_address[0]
        with hub.cond:
            hub.clients += 1
        if not helper.quiet:
            log(f"Page connected from {who}. Pages connected: {hub.clients}")
        sock.settimeout(5.0)
        buf = bytearray()
        seq = hub.seq                      # send only maps that arrive from now on
        next_status = 0.0
        try:
            while not helper.stopping.is_set():
                seq, message = hub.wait_newer(seq, 0.02)
                if message is not None:
                    sock.sendall(ws_frame(0x2, message))
                t = time.monotonic()
                if t >= next_status:
                    next_status = t + 1.0
                    sock.sendall(ws_frame(0x1, json.dumps(hub.status()).encode("utf-8")))
                # anything from the page?
                while (getattr(sock, "pending", lambda: 0)() > 0) or select.select([sock], [], [], 0)[0]:
                    try:
                        data = sock.recv(4096)
                    except (ssl.SSLWantReadError, socket.timeout, TimeoutError):
                        break
                    if not data:
                        return
                    buf += data
                    while True:
                        frame = ws_take_frame(buf)
                        if frame is None:
                            break
                        opcode, payload = frame
                        if opcode == 0x8:                       # close
                            sock.sendall(ws_frame(0x8, payload[:2]))
                            return
                        if opcode == 0x9:                       # ping
                            sock.sendall(ws_frame(0xA, payload))
                        elif opcode == 0x1:                     # text
                            self.page_message(sock, payload)
        except (OSError, ValueError):
            pass
        finally:
            with hub.cond:
                hub.clients -= 1
            if not helper.quiet:
                log(f"Page from {who} disconnected. Pages connected: {hub.clients}")

    def page_message(self, sock, payload):
        try:
            msg = json.loads(payload.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return
        if not isinstance(msg, dict):
            return
        if msg.get("type") == "ping":
            # The page works out the clock difference from this, so it can show how old each map is.
            reply = {"type": "pong", "t0": msg.get("t0"), "ts": now_ms()}
            sock.sendall(ws_frame(0x1, json.dumps(reply).encode("utf-8")))
        elif msg.get("type") == "note":
            text = str(msg.get("text", ""))[:300]
            log("Page: " + re.sub(r"[^\x20-\x7e]", "?", text))


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True
    # On Windows this option would let two programs listen on the same port at once, so it is
    # left off there. Elsewhere it only lets the helper restart without waiting.
    allow_reuse_address = (os.name != "nt")

    def __init__(self, addr, handler, helper, ssl_ctx=None):
        self.helper = helper
        self.ssl_ctx = ssl_ctx
        super().__init__(addr, handler)

    def process_request_thread(self, request, client_address):
        # The TLS handshake is done here, in the connection's own thread, so that a
        # slow or broken client cannot hold up the others.
        if self.ssl_ctx is not None:
            try:
                request.settimeout(10.0)
                request = self.ssl_ctx.wrap_socket(request, server_side=True)
                request.settimeout(None)
            except (OSError, ssl.SSLError):
                # Normal the first time a browser meets the home-made certificate.
                try:
                    request.close()
                except OSError:
                    pass
                return
        super().process_request_thread(request, client_address)

    def handle_error(self, request, client_address):
        if self.helper.verbose:
            super().handle_error(request, client_address)


class RedirectHandler(http.server.BaseHTTPRequestHandler):
    """Plain http on a second port: sends the browser on to the https address, to save typing."""
    protocol_version = "HTTP/1.1"
    server_version = "ESpheraVisionQuestHelper/" + VERSION
    sys_version = ""
    timeout = 30

    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        helper = self.server.helper
        host = (self.headers.get("Host") or "").strip()
        m = re.fullmatch(r"(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9.-]+)(:\d+)?", host)
        name = m.group(1) if m else (helper.addresses[0] if helper.addresses else "127.0.0.1")
        target = f"https://{name}:{helper.https_port}/"
        body = f"The page is at {target}\n".encode("utf-8")
        self.send_response(302)
        self.send_header("Location", target)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    do_HEAD = do_GET


# --------------------------------------------------------------------------- certificate

def local_addresses():
    """IPv4 addresses of this computer on its networks, most likely one first."""
    found = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            s.connect(("192.0.2.1", 9))       # no packet is sent: this only asks which interface would be used
            found.append(s.getsockname()[0])
        finally:
            s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            found.append(info[4][0])
    except OSError:
        pass
    out = []
    for a in found:
        if a not in out and not a.startswith("127.") and a != "0.0.0.0":
            out.append(a)
    return out


def settings_dir():
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
        return os.path.join(base, "ESpheraVision", "QuestHelper")
    return os.path.join(os.path.expanduser("~"), ".config", "espheravision", "quest-helper")


def ensure_certificate(folder, addresses):
    """Makes (or reuses) a self-signed certificate that names this computer's addresses. Returns (cert, key, made)."""
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
    except ImportError:
        raise SystemExit("This program needs the Python package 'cryptography' to make its https certificate.\n"
                         "Install it with:   python -m pip install cryptography")

    os.makedirs(folder, exist_ok=True)
    cert_path = os.path.join(folder, "cert.pem")
    key_path = os.path.join(folder, "key.pem")
    wanted = ["127.0.0.1"] + [a for a in addresses if a != "127.0.0.1"]
    now = datetime.datetime.now(datetime.timezone.utc)

    if os.path.isfile(cert_path) and os.path.isfile(key_path):
        try:
            with open(cert_path, "rb") as f:
                old = x509.load_pem_x509_certificate(f.read())
            san = old.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
            have = {str(ip) for ip in san.get_values_for_type(x509.IPAddress)}
            ends = getattr(old, "not_valid_after_utc", None) or old.not_valid_after.replace(tzinfo=datetime.timezone.utc)
            if set(wanted) <= have and ends - now > datetime.timedelta(days=30):
                return cert_path, key_path, False
        except Exception:
            pass                              # unreadable or old-style file: make a new one

    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "ESpheraVision Quest helper (this computer)")])
    alt = [x509.DNSName("localhost")] + [x509.IPAddress(ipaddress.ip_address(a)) for a in wanted]
    cert = (x509.CertificateBuilder()
            .subject_name(name).issuer_name(name)
            .public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - datetime.timedelta(days=1))
            .not_valid_after(now + datetime.timedelta(days=730))
            .add_extension(x509.SubjectAlternativeName(alt), critical=False)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False, key_encipherment=False,
                                         data_encipherment=False, key_agreement=False, key_cert_sign=False,
                                         crl_sign=False, encipher_only=False, decipher_only=False), critical=True)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(key.public_key()), critical=False)
            .sign(key, hashes.SHA256()))
    with open(key_path, "wb") as f:
        f.write(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                  serialization.NoEncryption()))
    try:
        os.chmod(key_path, 0o600)
    except OSError:
        pass
    with open(cert_path, "wb") as f:
        f.write(cert.public_bytes(serialization.Encoding.PEM))
    return cert_path, key_path, True


# --------------------------------------------------------------------------- the helper

def find_page_dir(given=None):
    here = os.path.dirname(os.path.abspath(__file__))
    candidates = [given] if given else []
    if getattr(sys, "frozen", False):                      # packaged as a Windows program
        candidates += [os.path.join(getattr(sys, "_MEIPASS", ""), "page"),
                       os.path.join(os.path.dirname(sys.executable), "page")]
    candidates += [os.path.join(here, "page"), os.path.dirname(here)]
    for c in candidates:
        if c and os.path.isfile(os.path.join(c, "index.html")) and os.path.isfile(os.path.join(c, "app.js")):
            return os.path.abspath(c)
    raise SystemExit("The Quest page files (index.html, app.js) were not found. Looked in:\n  "
                     + "\n  ".join(c for c in candidates if c))


def bind_first_free(make, port, tries):
    """Tries port, port+1, ... and returns (server, port). port 0 lets the system choose."""
    last = None
    for p in ([0] if port == 0 else range(port, port + tries)):
        try:
            return make(p)
        except OSError as e:
            last = e
    raise last


class Helper:
    def __init__(self, udp_port=DEFAULT_UDP_PORT, https_port=DEFAULT_HTTPS_PORT, http_port=DEFAULT_HTTP_PORT,
                 bind="0.0.0.0", page_dir=None, cert_dir=None, demo=False, verbose=False, quiet=False):
        self.udp_port, self.https_port, self.http_port = udp_port, https_port, http_port
        self.bind = bind
        self.page_dir = find_page_dir(page_dir)
        self.cert_dir = cert_dir or settings_dir()
        self.demo = demo
        self.verbose = verbose
        self.quiet = quiet
        self.hub = Hub()
        self.stopping = threading.Event()
        self.addresses = []
        self.cert_path = None
        self.cert_made = False
        self.udp = None
        self.https = None
        self.http = None
        self.threads = []
        self.bad_packets = 0

    # -- start and stop

    def start(self):
        self.addresses = local_addresses()
        self.cert_path, key_path, self.cert_made = ensure_certificate(self.cert_dir, self.addresses)
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        ctx.load_cert_chain(self.cert_path, key_path)

        self.udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            self.udp.bind(("127.0.0.1", self.udp_port))    # this computer only
        except OSError:
            self.udp.close()
            raise SystemExit(f"UDP port {self.udp_port} on this computer is already in use.\n"
                             "Is another copy of this helper running? Close it and start again.")
        self.udp_port = self.udp.getsockname()[1]
        self.udp.settimeout(0.25)

        def make_https(p):
            s = Server((self.bind, p), Handler, self, ctx)
            return s, s.server_address[1]
        self.https, self.https_port = bind_first_free(make_https, self.https_port, 10)

        if self.http_port is not None and self.http_port >= 0:
            def make_http(p):
                s = Server((self.bind, p), RedirectHandler, self)
                return s, s.server_address[1]
            try:
                self.http, self.http_port = bind_first_free(make_http, self.http_port, 10)
            except OSError:
                self.http, self.http_port = None, None
        else:
            self.http_port = None

        for target in (self.udp_loop, self.https.serve_forever) + ((self.http.serve_forever,) if self.http else ()):
            t = threading.Thread(target=target, daemon=True)
            t.start()
            self.threads.append(t)
        if self.demo:
            t = threading.Thread(target=self.demo_loop, daemon=True)
            t.start()
            self.threads.append(t)
        return self

    def stop(self):
        self.stopping.set()
        for s in (self.https, self.http):
            if s is not None:
                s.shutdown()
                s.server_close()
        if self.udp is not None:
            try:
                self.udp.close()
            except OSError:
                pass

    # -- the map from the plug-in

    def udp_loop(self):
        was_alive = False
        last_report = 0.0
        while not self.stopping.is_set():
            try:
                data, _ = self.udp.recvfrom(65536)
            except socket.timeout:
                data = None
            except OSError:
                if self.stopping.is_set():
                    return
                continue
            if data is not None:
                info = parse_plugin_packet(data)
                if info is None:
                    self.bad_packets += 1
                else:
                    self.hub.publish(data, info, demo=(info["source"] == 0xDE30 and self.demo))
            # tell the person at the computer when the plug-in starts or stops sending
            st = self.hub.status()
            alive = st["pluginAlive"] and not st["demo"]
            t = time.monotonic()
            if alive != was_alive and not self.quiet:
                if alive:
                    log("Plug-in: maps are arriving." if st["levels"] else
                        "Plug-in: maps are arriving, but without levels. The background step in the headset "
                        "needs ESpheraVision 0.3.0 or later.")
                elif st["mapsReceived"]:
                    log("Plug-in: no map for 1.5 s. Is the ESpheraVision window open, and is sound reaching the track?")
                was_alive = alive
                last_report = t
            elif alive and t - last_report > 30.0 and not self.quiet:
                more = "  WARNING: two plug-in windows are sending at once." if st["sources"] > 1 else ""
                log(f"Plug-in: {st['mapsPerSecond']:.1f} maps a second. Pages connected: {st['pages']}.{more}")
                last_report = t

    def demo_loop(self):
        demo = DemoMap()
        sender = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        t0 = time.monotonic()
        try:
            while not self.stopping.wait(0.14):
                st = self.hub.status()
                if st["pluginAlive"] and not st["demo"]:
                    continue                                # the real plug-in is sending: stay out of the way
                sender.sendto(demo.packet(time.monotonic() - t0), ("127.0.0.1", self.udp_port))
        finally:
            sender.close()

    # -- what to tell the person

    def banner(self):
        L = ["", f"ESpheraVision Quest helper {VERSION}", ""]
        if not self.addresses:
            L += ["This computer does not seem to be on a network. Join the same Wi-Fi as the headset, then start again.", ""]
        addr = self.addresses[0] if self.addresses else "127.0.0.1"
        L += ["1. Reaper: ESpheraVision window open on the ZM-1 track, map moving."
              if not self.demo else "1. Demo mode: a made-up source sweeps left and right and never stops. No plug-in needed.\n"
                                    "   In the headset, hold a pinch for 2 seconds at the noise test and again at the background\n"
                                    "   step, to carry on with neither: with a source that never stops they find nothing.",
              "2. Headset and this computer on the same Wi-Fi.",
              "3. In the Quest browser, type this address:", ""]
        if self.http_port:
            L += [f"        {addr}:{self.http_port}", "",
                  f"   It forwards to  https://{addr}:{self.https_port}/  (that address also works, typed in full)."]
        else:
            L += [f"        https://{addr}:{self.https_port}/"]
        L += ["   The browser warns that the connection is not private. That is expected, because this",
              "   computer made its own certificate: choose Advanced, then Proceed.", "",
              "4. Press Start live map on the page, and bookmark the page for next time.", ""]
        if len(self.addresses) > 1:
            L += ["This computer has more than one network address. If the one above does not load, try: "
                  + ", ".join(self.addresses[1:]), ""]
        L += ["Windows may ask whether to allow this program on the network: allow it for private networks.",
              f"Listening for the plug-in on this computer only (UDP port {self.udp_port}).",
              "Leave this window open. Close it, or press Ctrl+C, to stop.", ""]
        if self.cert_made:
            L += ["A new certificate was made for this computer's current address, so the browser will ask once more.", ""]
        return "\n".join(L)


# --------------------------------------------------------------------------- self test

def client_context(cert_path):
    """A TLS client that trusts exactly the helper's own certificate. Used by the self test and the tests."""
    ctx = ssl.create_default_context(cafile=cert_path)
    # The certificate is its own issuer and is not a certificate authority. Python 3.13's
    # strict checking refuses that as a trust root, so the strict flag is cleared here.
    # The name and the signature are still checked.
    ctx.verify_flags &= ~getattr(ssl, "VERIFY_X509_STRICT", 0)
    return ctx


SELFTEST_CHECKS = 5


def selftest():
    """Starts everything on this computer only, sends itself one map and reads it back as the page would."""
    import tempfile
    results = []

    def check(cond, label):
        results.append(bool(cond))
        print(f"  {'PASS' if cond else 'FAIL'}  {label}", flush=True)

    with tempfile.TemporaryDirectory() as tmp:
        h = Helper(udp_port=0, https_port=0, http_port=0, bind="127.0.0.1", cert_dir=tmp, quiet=True).start()
        try:
            ctx = client_context(h.cert_path)

            def get(path):
                with socket.create_connection(("127.0.0.1", h.https_port), timeout=5) as raw:
                    with ctx.wrap_socket(raw, server_hostname="127.0.0.1") as s:
                        s.sendall(f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{h.https_port}\r\nConnection: close\r\n\r\n".encode())
                        data = b""
                        while True:
                            chunk = s.recv(65536)
                            if not chunk:
                                break
                            data += chunk
                head, _, body = data.partition(b"\r\n\r\n")
                return head.split(b"\r\n")[0].decode(), body

            status, body = get("/")
            check(status.endswith("200 OK") and b"ESpheraVision" in body, "page served over https with this computer's certificate")
            # Every file the page loads must be in the package: one missing and the page does not start at all.
            status, body = get("/app.js")
            wanted = sorted(set(m.decode() for m in re.findall(rb"from\s+'\./([^']+)'", body)))
            missing = [w for w in wanted if not get("/" + w)[0].endswith("200 OK")]
            check(status.endswith("200 OK") and len(wanted) >= 4 and not missing,
                  f"every file the page loads is served ({len(wanted)} files)" + (": missing " + ", ".join(missing) if missing else ""))
            status, body = get("/status.json")
            check(status.endswith("200 OK") and json.loads(body).get("esvHelper") is True, "status address answers")

            raw = socket.create_connection(("127.0.0.1", h.https_port), timeout=5)
            s = ctx.wrap_socket(raw, server_hostname="127.0.0.1")
            key = base64.b64encode(os.urandom(16)).decode()
            s.sendall((f"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:{h.https_port}\r\nUpgrade: websocket\r\n"
                       f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n"
                       f"Origin: https://127.0.0.1:{h.https_port}\r\n\r\n").encode())
            head = b""
            while b"\r\n\r\n" not in head:
                head += s.recv(1)
            check(b" 101 " in head and ws_accept(key).encode() in head, "map stream opens (WebSocket)")

            values = bytes((i * 7) % 256 for i in range(200 * 100))
            packet = build_plugin_packet(values, 200, 100, frame=5, source=0x4242)
            sender = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            got = None
            buf = bytearray()
            s.settimeout(0.3)
            deadline = time.monotonic() + 5.0
            while got is None and time.monotonic() < deadline:
                sender.sendto(packet, ("127.0.0.1", h.udp_port))
                try:
                    data = s.recv(65536)
                except (socket.timeout, TimeoutError):
                    continue
                if not data:
                    break
                buf += data
                while True:
                    frame = ws_take_frame(buf)
                    if frame is None:
                        break
                    if frame[0] == 0x2:
                        got = frame[1]
            sender.close()
            s.close()
            check(got is not None and got[:4] == HELPER_MAGIC and got[HELPER_HEADER_BYTES:] == packet,
                  "a map sent to the helper reaches the page unchanged")
        finally:
            h.stop()
    ok = all(results) and len(results) == SELFTEST_CHECKS       # every check ran, and every one passed
    print(f"\n{sum(results)} of {len(results)} checks passed", flush=True)
    return 0 if ok else 1


# --------------------------------------------------------------------------- main

def main(argv=None):
    ap = argparse.ArgumentParser(description="ESpheraVision Quest helper: passes the plug-in's map to the headset's browser.")
    ap.add_argument("--demo", action="store_true", help="send a made-up moving map when the plug-in is not sending")
    ap.add_argument("--https-port", type=int, default=DEFAULT_HTTPS_PORT)
    ap.add_argument("--http-port", type=int, default=DEFAULT_HTTP_PORT, help="plain http port that forwards to https, -1 for none")
    ap.add_argument("--udp-port", type=int, default=DEFAULT_UDP_PORT, help="must match the plug-in (ESV_STREAM_PORT)")
    ap.add_argument("--bind", default="0.0.0.0", help="network address to serve the page on")
    ap.add_argument("--page-dir", default=None, help="folder with index.html and app.js")
    ap.add_argument("--cert-dir", default=None, help="folder for the certificate (default: user settings folder)")
    ap.add_argument("--verbose", action="store_true")
    ap.add_argument("--selftest", action="store_true", help="check the program on this computer and exit")
    ap.add_argument("--version", action="version", version=VERSION)
    args = ap.parse_args(argv)

    if args.selftest:
        return selftest()

    console_no_pause()
    helper = Helper(udp_port=args.udp_port, https_port=args.https_port,
                    http_port=(None if args.http_port < 0 else args.http_port),
                    bind=args.bind, page_dir=args.page_dir, cert_dir=args.cert_dir,
                    demo=args.demo, verbose=args.verbose).start()
    print(helper.banner(), flush=True)
    try:
        while True:
            time.sleep(1.0)
    except KeyboardInterrupt:
        pass
    finally:
        helper.stop()
    return 0


def run():
    """Runs main(). When the packed Windows program stops on an error, the window is kept open so the reason can be read."""
    code = 0
    try:
        code = main()
    except SystemExit as e:
        code = e.code
        if isinstance(code, str):
            print("\n" + code, flush=True)
            code = 1
    except Exception:
        import traceback
        traceback.print_exc()
        print("\nThe helper stopped on an error. Please send the lines above to Fable.", flush=True)
        code = 1
    packed = getattr(sys, "frozen", False)
    checking = any(a in sys.argv for a in ("--selftest", "--version", "-h", "--help"))
    if packed and code not in (0, None) and not checking:
        try:
            if sys.stdin is not None and sys.stdin.isatty():
                input("\nPress Enter to close this window.")
        except (EOFError, OSError, RuntimeError):
            pass
    return code or 0


if __name__ == "__main__":
    sys.exit(run())
