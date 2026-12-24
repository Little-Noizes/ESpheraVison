#!/usr/bin/env python3
"""
Browser tests for the Quest see-through page, with no headset.

  1. Desktop preview (index.html?sim): the page loads, draws, and reports no errors.
  2. Emulated Quest 3 (Meta's IWER emulator): the real see-through code path is run:
     session start, controller registration, checks, hold-to-restart, then hands.

These tests prove the page logic. They do not prove tracking accuracy or how the
see-through picture lines up: that is what the test on the real headset is for.

Set-up, once:
    cd quest && npm install            (fetches the emulator, a test-only dependency)
    pip install playwright             (plus a Chrome or Chromium on the machine)
Run:
    python3 quest/tests/run_browser_tests.py [--chrome /path/to/chrome] [--shots DIR]
"""
import argparse, functools, http.server, json, os, sys, threading, time

from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
QUEST = os.path.dirname(HERE)
IWER = os.path.join(QUEST, "node_modules", "iwer", "build", "iwer.min.js")


def serve(root):
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a, **k):
            pass
    handler = functools.partial(Quiet, directory=root)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


class Checker:
    def __init__(self):
        self.n = 0
        self.bad = 0

    def ok(self, cond, label, detail=""):
        self.n += 1
        if not cond:
            self.bad += 1
        print(f"  {'PASS' if cond else 'FAIL'}  {label}{('  ' + detail) if detail else ''}")


def near(a, b, tol):
    return a is not None and abs(a - b) <= tol


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--chrome", default=os.environ.get("CHROME", "/usr/bin/google-chrome"))
    ap.add_argument("--shots", default=os.path.join(HERE, "out"))
    args = ap.parse_args()
    os.makedirs(args.shots, exist_ok=True)
    if not os.path.exists(IWER):
        sys.exit("Emulator not found. Run 'npm install' in the quest folder first.")

    srv, base = serve(QUEST)
    chk = Checker()
    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=args.chrome, headless=True,
            args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])

        # ---------------------------------------------------------- 1. desktop preview
        print("Desktop preview")
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html?sim")
        page.wait_for_function("window.__esv && window.__esv.state === 'show'", timeout=15000)
        page.wait_for_timeout(600)
        s = page.evaluate("({d: __esv.reg.dist, skew: __esv.reg.skewDeg, n: __esv.spots.length,"
                          " c: __esv.checks.map(c => ({d: c.d, pass: c.pass, id: c.nearest.id}))})")
        chk.ok(near(s["d"], 1.5, 1e-6), "mic to wall 1.5 m", f"{s['d']:.4f}")
        chk.ok(near(s["skew"], 0, 1e-6), "square to the wall")
        chk.ok(s["n"] == 4, "four test spots")
        chk.ok(s["c"][0]["id"] == "l" and s["c"][0]["pass"] and near(s["c"][0]["d"], 0.0229, 0.002),
               "check 1: about 2.3 cm from 30 deg left, PASS", f"{s['c'][0]['d'] * 100:.1f} cm")
        chk.ok(s["c"][1]["id"] == "r" and not s["c"][1]["pass"] and near(s["c"][1]["d"], 0.064, 0.002),
               "check 2: about 6.4 cm from 30 deg right, OVER", f"{s['c'][1]['d'] * 100:.1f} cm")
        page.screenshot(path=os.path.join(args.shots, "preview.png"))
        chk.ok(not errors, "no page errors", "; ".join(errors)[:300])
        page.close()

        # ------------------------------------------------- 2. emulated Quest 3, controllers
        print("Emulated Quest 3, controllers")
        ctx = browser.new_context(viewport={"width": 1280, "height": 800})
        ctx.add_init_script(path=IWER)
        ctx.add_init_script("""
            window.xrDevice = new IWER.XRDevice(IWER.metaQuest3);
            window.xrDevice.installRuntime({ forceInstall: true });
            window.xrDevice.position.set(0.4, 1.6, 1.0);
        """)
        page = ctx.new_page()
        errors = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(base + "/index.html")
        page.wait_for_function("!document.getElementById('start').disabled", timeout=15000)
        chk.ok(True, "page sees a see-through capable browser")
        page.click("#start")
        page.wait_for_function("window.__esv.state === 'micTop'", timeout=15000)
        chk.ok(True, "see-through session started, waiting for the mic point")
        mode = page.evaluate("xrDevice.activeSession ? xrDevice.activeSession.environmentBlendMode : null")
        chk.ok(mode == "alpha-blend", "session is see-through (alpha-blend)", str(mode))

        def touch(pos, hand="right", hold_ms=120):
            page.evaluate(f"xrDevice.controllers.{hand}.position.set({pos[0]}, {pos[1]}, {pos[2]})")
            page.wait_for_timeout(450)                     # let the 0.3 s average fill
            page.evaluate(f"xrDevice.controllers.{hand}.updateButtonValue('trigger', 1)")
            page.wait_for_timeout(hold_ms)
            page.evaluate(f"xrDevice.controllers.{hand}.updateButtonValue('trigger', 0)")
            page.wait_for_timeout(200)

        page.wait_for_function("window.__esv.probeKind !== 'none'", timeout=8000)
        kind = page.evaluate("__esv.probeKind")
        chk.ok(kind == "right controller", "blue dot is on the right controller", kind)

        touch((0.0, 1.55, 0.0))
        chk.ok(page.evaluate("__esv.state") == "wallAhead", "mic point taken")
        touch((0.0, 1.5, -1.5))
        chk.ok(page.evaluate("__esv.state") == "wallSecond", "straight-ahead point taken")
        touch((0.05, 1.2, -1.5))                           # too close to mark C: must be refused
        chk.ok(page.evaluate("__esv.state") == "wallSecond" and "0.3 m" in page.evaluate("__esv.message"),
               "second wall point too close is refused with a reason")
        touch((1.1, 1.0, -1.5))
        chk.ok(page.evaluate("__esv.state") == "show", "wall point taken, spots shown")
        r = page.evaluate("({d: __esv.reg.dist, skew: __esv.reg.skewDeg, h: __esv.reg.mic[1],"
                          " spots: __esv.spots.map(s => ({id: s.id, x: s.x, h: s.h}))})")
        chk.ok(near(r["d"], 1.5, 0.002), "mic to wall 1.5 m from the emulated touches", f"{r['d']:.4f}")
        chk.ok(near(r["skew"], 0, 0.1), "square to the wall", f"{r['skew']:.3f} deg")
        sp = {q["id"]: q for q in r["spots"]}
        chk.ok(near(sp["l"]["x"], -0.866, 0.003) and near(sp["r"]["x"], 0.866, 0.003),
               "30 deg spots 0.87 m either side of C", f"{sp['l']['x']:.3f}, {sp['r']['x']:.3f}")
        chk.ok(near(sp["u"]["h"] - sp["c"]["h"], 0.546, 0.003), "20 deg spot 0.55 m above C",
               f"{sp['u']['h'] - sp['c']['h']:.3f}")

        touch((-0.866, r["h"], -1.5))                      # exactly on the 30 deg left spot
        touch((0.866 + 0.06, r["h"], -1.5))                # 6 cm right of the 30 deg right spot
        c = page.evaluate("__esv.checks.map(c => ({id: c.nearest.id, d: c.d, pass: c.pass}))")
        chk.ok(len(c) == 2 and c[0]["id"] == "l" and c[0]["pass"] and c[0]["d"] < 0.003,
               "touching the 30 deg left spot reads under 0.3 cm, PASS", f"{c[0]['d'] * 100:.2f} cm")
        chk.ok(c[1]["id"] == "r" and not c[1]["pass"] and near(c[1]["d"], 0.06, 0.003),
               "touching 6 cm off reads 6 cm, OVER", f"{c[1]['d'] * 100:.2f} cm")
        page.evaluate("xrDevice.position.set(0.5, 1.6, 1.2)")
        page.wait_for_timeout(500)
        page.screenshot(path=os.path.join(args.shots, "emulator-controllers.png"))
        text = page.evaluate("__esv.resultsText()")
        chk.ok("Mic to wall: 1.5" in text and "Checks (2)" in text, "results text is filled in")

        # left trigger also confirms; the point still comes from the right controller
        page.evaluate("xrDevice.controllers.right.position.set(0.0, 2.046, -1.5)")
        page.wait_for_timeout(450)
        page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 1)")
        page.wait_for_timeout(120)
        page.evaluate("xrDevice.controllers.left.updateButtonValue('trigger', 0)")
        page.wait_for_timeout(200)
        c = page.evaluate("__esv.checks.map(c => ({id: c.nearest.id, d: c.d}))")
        chk.ok(len(c) == 3 and c[2]["id"] == "u" and c[2]["d"] < 0.004,
               "left trigger confirms, point taken from the right controller", f"{c[-1]['d'] * 100:.2f} cm")

        # hold to start again
        touch((0.3, 1.2, -0.5), hold_ms=1800)
        chk.ok(page.evaluate("__esv.state") == "micTop" and page.evaluate("__esv.checks.length") == 0,
               "holding for 1.8 s starts again")

        # --------------------------------------------------- 3. emulated Quest 3, hands
        print("Emulated Quest 3, hands")
        page.evaluate("xrDevice.primaryInputMode = 'hand'")
        page.wait_for_function("window.__esv.probeKind.includes('fingertip')", timeout=8000)
        chk.ok(page.evaluate("__esv.probeKind") == "right fingertip", "blue dot moves to the right fingertip")

        def tip():
            return page.evaluate("""(() => { const s = xrDevice.activeSession; let out = null;
                for (const src of s.inputSources) if (src.hand && src.handedness === 'right') out = true; return out; })()""")
        chk.ok(tip() is True, "right hand is an input source")

        def pinch_left(right_hand_pos):
            page.evaluate(f"xrDevice.hands.right.position.set({right_hand_pos[0]}, {right_hand_pos[1]}, {right_hand_pos[2]})")
            page.wait_for_timeout(450)
            page.evaluate("xrDevice.hands.left.updatePinchValue(1)")
            page.wait_for_timeout(150)
            page.evaluate("xrDevice.hands.left.updatePinchValue(0)")
            page.wait_for_timeout(250)

        pinch_left((0.0, 1.5, 0.0))
        chk.ok(page.evaluate("__esv.state") == "wallAhead", "left pinch confirms the mic point")
        pinch_left((0.0, 1.5, -1.5))
        pinch_left((1.0, 1.5, -1.5))
        st = page.evaluate("__esv.state")
        chk.ok(st == "show", "hands-only registration completes", st)
        if st == "show":
            d = page.evaluate("__esv.reg.dist")
            chk.ok(near(d, 1.5, 0.01), "mic to wall 1.5 m from fingertip touches", f"{d:.4f}")
        page.screenshot(path=os.path.join(args.shots, "emulator-hands.png"))

        # end the session: results must be on the page
        page.evaluate("xrDevice.activeSession.end()")
        page.wait_for_function("window.__esv.state === 'idle'", timeout=8000)
        shown = page.evaluate("document.getElementById('results').textContent")
        chk.ok("Mic to wall" in shown and not page.evaluate("document.getElementById('resultsWrap').hidden"),
               "results are listed on the page after leaving see-through")
        chk.ok(not errors, "no page errors", "; ".join(errors)[:400])
        browser.close()

    srv.shutdown()
    print(f"\n{chk.n - chk.bad} of {chk.n} checks passed")
    sys.exit(1 if chk.bad else 0)


if __name__ == "__main__":
    main()
