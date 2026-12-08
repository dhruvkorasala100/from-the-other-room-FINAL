"""Rebuild targets/spreads.mind from the three target images.

Usage (from the repo root):  pip install playwright && playwright install chromium
                             python tools/compile.py
Keep the order below: it must match TARGET_SCENE in app.js (3 full spreads, then left/right page of each).
"""
import base64, subprocess, sys, time, os
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
srv = subprocess.Popen([sys.executable, "-m", "http.server", "8765"], cwd=ROOT,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page()
        pg.goto("http://localhost:8765/tools/compile.html")
        pg.wait_for_function("window.ready === true")
        names = ["ricefields", "reservoir", "ganeshtemple",
                 "ricefields_left", "ricefields_right", "reservoir_left", "reservoir_right",
                 "ganeshtemple_left", "ganeshtemple_right",
                 "ricefields_print", "reservoir_print", "ganeshtemple_print",
                 "ricefields_print_left", "ricefields_print_right", "reservoir_print_left", "reservoir_print_right",
                 "ganeshtemple_print_left", "ganeshtemple_print_right",
                 "ricefields_print_side_left", "ricefields_print_side_right", "ricefields_print_tilt_back",
                 "reservoir_print_side_left", "reservoir_print_side_right", "reservoir_print_tilt_back",
                 "ganeshtemple_print_side_left", "ganeshtemple_print_side_right", "ganeshtemple_print_tilt_back",
                 "ricefields_print_tilt_forward", "reservoir_print_tilt_forward", "ganeshtemple_print_tilt_forward"]
        data = pg.evaluate("compileTargets(%s)" % [f"../targets/{n}.jpg" for n in names])
        out = os.path.join(ROOT, "targets", "spreads.mind")
        open(out, "wb").write(base64.b64decode(data))
        print("wrote", out)
        b.close()
finally:
    srv.terminate()
