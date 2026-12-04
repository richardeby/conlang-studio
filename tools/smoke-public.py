"""Smoke test of the public build (dist-public/, built by `npm run build:public`), under its real headers.

    python -I tools/smoke-public.py [--with-help] [--out FOLDER] [--rounds 2] [--sizes 475x605,932x520,390x844,1440x900]
    python -I tools/smoke-public.py --url https://conlang.thecodingrecruiter.com     (after a deploy: the live copy)

The live copy is built with Help: `npm run build:public:help` builds it in, and --with-help tests it.
`npm run build:public` leaves Help out; without --with-help the test expects it left out entirely (no button, none
of its words in the files).

Without --url it serves dist-public/ on 127.0.0.1 with the headers in dist-public/_headers (the CSP among them), as
Cloudflare does. First it reads every file the copy serves and checks Help's words are in the files exactly when Help
is expected. Then, at each size and twice back to back, it drives the app with real clicks (taps on the phone
sizes):

  without --with-help: no Help button, About as before;
  with --with-help: open Help beside About, scroll it to the end (a finger on the phone sizes, the wheel on the
  desktop) and close it, and on the second round close it by tapping outside it (Escape on the desktop);
  create a language; draw a letter with curves (its details and the Canvas show the example placeholders);
  import a picture (a "photo of a sketch") and Redraw over it;
  refuse an SVG picture and a renamed one; make a word from copies of the two letters (the letters stay as they
  were); type letters by their keys and the word by its spelling in the Canvas; export the font with square and
  with fitted spacing; Save to file; a second language; Save all projects; Delete my data; refuse files that carry
  an SVG picture; Open file (everything back, compared field by field); Delete my data again; Open the all-projects
  file (both back); the "already here" question; deleting a language through the app's own dialog.

All the while: no /api request and nothing to another host, no service worker, no manifest errors, no CSP
violation, no page or console errors. Screenshots and the saved files go to --out. Ends with ALL PASS or a list.
Playwright and its own Chromium must already be installed: this script installs nothing.
"""
import argparse
import base64
import hashlib
import json
import math
import re
import site
import struct
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.append(site.getusersitepackages())  # Playwright sits in the user site-packages, which `python -I` leaves out
from playwright.sync_api import sync_playwright  # noqa: E402

sys.stdout.reconfigure(encoding="utf-8", errors="replace")

APP = Path(__file__).resolve().parent.parent
DIST = APP / "dist-public"
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json",
    ".png": "image/png",
    ".txt": "text/plain; charset=utf-8",
}
SIZES = {
    "475x605": dict(width=475, height=605, mobile=True),    # Fold folded, Chrome tab
    "932x520": dict(width=932, height=520, mobile=True),    # Fold unfolded, Chrome tab
    "390x844": dict(width=390, height=844, mobile=True),    # iPhone width
    "1440x900": dict(width=1440, height=900, mobile=False),  # desktop
}

# The example placeholders (src/public/examples.ts) that a letter's details and a sample's fields show.
LETTER_EXAMPLES = ["Ka", "Sun", "/ka/", "Written in one stroke, top to bottom."]
SAMPLE_EXAMPLES = ["Hello, friend", "Used between close friends."]

# The Help panel's shape (src/public/helpText.ts): steps, areas, the symbol editor's tools, troubleshooting items.
HELP_SHAPE = {"steps": 3, "areas": 11, "tools": 7, "trouble": 6}

# Words only the Help panel carries: in the served files exactly when the build has Help on.
HELP_MARKERS = ["What each area does", "How to use ConLang Studio"]

# ---------------------------------------------------------------------------------------------- local server


def read_headers(path):
    """Cloudflare's _headers format: a path pattern on its own line, then indented 'Name: value' lines."""
    rules, current = [], None
    for raw in path.read_text(encoding="utf-8").splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        if not raw[0].isspace():
            current = (raw.strip(), [])
            rules.append(current)
        elif current is not None:
            name, _, value = raw.strip().partition(":")
            current[1].append((name.strip(), value.strip()))
    return rules


def pattern_matches(pattern, path):
    if "*" in pattern:
        prefix, suffix = pattern.split("*", 1)
        return path.startswith(prefix) and path.endswith(suffix) and len(path) >= len(prefix) + len(suffix)
    return path == pattern


def headers_for(rules, path):
    """Every matching rule in file order; a header set twice is joined with a comma, "! Name" removes one."""
    out = {}
    for pattern, pairs in rules:
        if not pattern_matches(pattern, path):
            continue
        for name, value in pairs:
            key = name.lstrip("!").strip().lower()
            if name.startswith("!"):
                out.pop(key, None)
            elif key in out:
                out[key] = (out[key][0], f"{out[key][1]}, {value}")
            else:
                out[key] = (name, value)
    return list(out.values())


def start_server(root, log):
    rules = read_headers(root / "_headers")

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
            log.append(path)
            file = root / ("index.html" if path == "/" else path.lstrip("/"))
            ok = (
                path != "/_headers"
                and file.is_file()
                and root.resolve() in file.resolve().parents
            )
            body = file.read_bytes() if ok else b"Not found"
            self.send_response(200 if ok else 404)
            self.send_header("Content-Type", TYPES.get(file.suffix, "application/octet-stream") if ok else "text/plain")
            self.send_header("Content-Length", str(len(body)))
            for name, value in headers_for(rules, path):
                self.send_header(name, value)
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, f"http://127.0.0.1:{server.server_address[1]}"


def served_texts(base):
    """Every text file the copy serves: dist-public/ itself, or (with --url) the page, its files and their chunks."""
    if base is None:
        return {
            str(path.relative_to(DIST)): path.read_text(encoding="utf-8", errors="replace")
            for path in sorted(DIST.rglob("*"))
            if path.is_file() and path.suffix != ".png"
        }
    texts, queue = {}, ["/", "/manifest.webmanifest", "/licenses.txt"]
    while queue:
        path = queue.pop()
        if path in texts:
            continue
        try:
            with urllib.request.urlopen(base + path) as response:
                texts[path] = response.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError:
            if path == "/":
                raise
            continue  # a name in the code that only looks like a built file

        # Files named in the page, and chunks named inside the built JavaScript (the font screen loads later).
        for found in re.findall(r"(?:/assets/|\./)?([A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(?:js|css))", texts[path]):
            queue.append(f"/assets/{found}")
    return texts


# ---------------------------------------------------------------------------------------------- test files


def png_bytes(width, height, pixel):
    """A plain RGB PNG from pixel(x, y) -> (r, g, b). No imaging library needed."""
    rows = bytearray()
    for y in range(height):
        rows.append(0)
        for x in range(width):
            rows.extend(pixel(x, y))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")


def sketch_png():
    """A 'photo of a sketch': a pencil triangle on warm paper."""
    size = 240
    corners = [(120, 40), (200, 190), (40, 190)]

    def near_edge(x, y):
        for (ax, ay), (bx, by) in zip(corners, corners[1:] + corners[:1]):
            dx, dy = bx - ax, by - ay
            t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)))
            if math.hypot(x - (ax + t * dx), y - (ay + t * dy)) < 5:
                return True
        return False

    return png_bytes(size, size, lambda x, y: (40, 38, 36) if near_edge(x, y) else (236, 230, 218))


SVG = b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'


def crafted(saved, mode):
    """A saved file with its first picture swapped for an SVG: declared as SVG, or as a PNG holding SVG bytes."""
    data = json.loads(saved.read_text(encoding="utf-8"))
    asset = data["assets"][0]
    asset["mime"] = "image/svg+xml" if mode == "type" else "image/png"
    asset["dataBase64"] = base64.b64encode(SVG).decode()
    asset["hash"] = hashlib.sha256(SVG).hexdigest()
    return data


# ---------------------------------------------------------------------------------------------- the run


class Smoke:
    def __init__(self, args):
        self.args = args
        self.out = Path(args.out)
        self.out.mkdir(parents=True, exist_ok=True)
        self.results = []
        self.shots = []

    def check(self, name, ok, detail=""):
        self.results.append((name, bool(ok), detail))
        print(f"{'PASS' if ok else 'FAIL'}  {name}{f' - {detail}' if detail and not ok else ''}", flush=True)
        return ok

    def shot(self, page, label):
        path = self.out / f"{label}.png"
        page.screenshot(path=str(path))
        self.shots.append(str(path))


JS_ENTRIES = """async () => {
  const db = await new Promise((ok, no) => { const r = indexedDB.open('conlang-studio'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
  const all = (name) => new Promise((ok) => {
    if (!db.objectStoreNames.contains(name)) return ok([])
    const r = db.transaction(name).objectStore(name).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => ok([])
  })
  const [projects, entries, samples] = [await all('projects'), await all('entries'), await all('samples')]
  db.close()
  return {
    projects: projects.filter((p) => !p.deletedAt).map((p) => p.name),
    entries: entries.filter((e) => !e.deletedAt).map((e) => ({ id: e.id, n: e.glyphNumber, kind: e.visual.kind,
      vector: e.visual.vector ? JSON.stringify(e.visual.vector) : null, keys: e.keys || [], word: !!e.dictionary,
      revision: e.revision, updatedAt: e.updatedAt })),
    samples: samples.filter((s) => !s.deletedAt).map((s) => s.tokens),
  }
}"""


JS_HELP = """() => {
  const modal = document.querySelector('[data-testid=help-modal]'), body = document.querySelector('[data-testid=help-body]')
  if (!modal || !body) return null
  const box = modal.getBoundingClientRect(), view = body.getBoundingClientRect()
  const last = [...body.querySelectorAll('.help-item')].pop().getBoundingClientRect()
  const sections = [...body.querySelectorAll(':scope > section')]
  return {
    title: modal.querySelector('h2')?.textContent,
    sections: sections.map((section) => section.querySelector('h3')?.textContent),
    steps: body.querySelectorAll('.help-steps > li').length,
    areas: sections[1]?.querySelectorAll(':scope > .help-list > .help-item').length,
    tools: body.querySelectorAll('.help-tools > .help-item').length,
    trouble: sections[2]?.querySelectorAll(':scope > .help-list > .help-item').length,
    inView: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
    wide: body.scrollWidth - body.clientWidth,
    top: Math.round(body.scrollTop), max: body.scrollHeight - body.clientHeight,
    lastShown: last.top >= view.top - 1 && last.bottom <= view.bottom + 1,
    focused: document.activeElement === body,
  }
}"""


JS_OUTSIDE_SPOT = """() => {
  // Buttons whose press would show: a dialog, the file picker, or another view.
  const panel = document.querySelector('[data-testid=help-modal]').getBoundingClientRect()
  const picks = ['.empty-project', '.rail-head .mini-add', '.pal-add', '.rail-nav button:not(.on)']
  for (const el of picks.flatMap((selector) => [...document.querySelectorAll(selector)])) {
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    const under = x >= panel.left - 4 && x <= panel.right + 4 && y >= panel.top - 4 && y <= panel.bottom + 4
    if (!under && x > 0 && y > 0 && x < innerWidth && y < innerHeight) return { x, y, name: el.textContent.trim() || el.className }
  }
  return null
}"""


def normal(bundle):
    """A saved language without its ids and times, entries by glyph number, so two saves can be compared."""
    by_id = {entry["id"]: entry["glyphNumber"] for entry in bundle["entries"]}
    entries = []
    for entry in sorted(bundle["entries"], key=lambda item: item["glyphNumber"]):
        visual = entry["visual"]
        entries.append({
            "n": entry["glyphNumber"], "name": entry.get("name"), "meaning": entry.get("meaning"),
            "keys": entry.get("keys", []), "word": bool(entry.get("dictionary")), "status": entry.get("status"),
            "library": entry.get("library"), "kind": visual["kind"], "asset": visual.get("assetId"),
            "vector": visual.get("vector"), "madeFrom": [by_id.get(i, i) for i in entry.get("derivedFrom") or []],
            "revision": entry.get("revision"),
        })
    samples = [
        [{**token, "entryId": by_id.get(token.get("entryId"), token.get("entryId"))} if token.get("kind") == "entry" else token
         for token in sample["tokens"]]
        for sample in sorted(bundle["samples"], key=lambda item: item["number"])
    ]
    assets = sorted((asset["hash"], asset["mime"]) for asset in bundle["assets"])
    return {"name": bundle["project"]["name"], "kind": bundle["project"]["kind"], "entries": entries,
            "samples": samples, "assets": assets, "rules": len(bundle["rules"])}


def run_size(smoke, browser, base, size_name, server_log):
    spec = SIZES[size_name]
    context = browser.new_context(
        viewport={"width": spec["width"], "height": spec["height"]},
        is_mobile=spec["mobile"],
        has_touch=spec["mobile"],
        accept_downloads=True,
    )
    # Every CSP violation is also said on the console, which (unlike page state) outlives the reloads.
    context.add_init_script(
        "document.addEventListener('securitypolicyviolation', (e) => console.warn("
        "`CSP-VIOLATION ${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`))"
    )
    page = context.new_page()
    page.set_default_timeout(20000)
    cdp = context.new_cdp_session(page)
    errors, console_errors, csp_console, requests = [], [], [], []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def on_console(message):
        text = message.text
        if "CSP-VIOLATION" in text or "Content Security Policy" in text or "Refused to" in text:
            csp_console.append(text)
        elif message.type == "error":
            console_errors.append(text)

    page.on("console", on_console)
    page.on("request", lambda request: requests.append(request.url))
    host = urllib.parse.urlsplit(base).netloc
    tag = size_name
    files = smoke.out / "files" / size_name
    files.mkdir(parents=True, exist_ok=True)
    sketch = files / "sketch-photo.png"
    sketch.write_bytes(sketch_png())
    svg = files / "sketch.svg"
    svg.write_bytes(SVG)
    fake = files / "renamed-svg.png"
    fake.write_bytes(SVG)

    def click(selector, **kw):
        page.click(selector, **kw)
        page.wait_for_timeout(180)  # a person's pace: Chrome drops a tap right after a drag

    def drag(points):
        """One stroke on the drawing canvas: touch on the phone sizes, the mouse on the desktop."""
        if spec["mobile"]:
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": points[0][0], "y": points[0][1]}]})
            for x, y in points[1:]:
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y}]})
                page.wait_for_timeout(12)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        else:
            page.mouse.move(*points[0])
            page.mouse.down()
            for x, y in points[1:]:
                page.mouse.move(x, y)
                page.wait_for_timeout(12)
            page.mouse.up()
        page.wait_for_timeout(250)

    def stroke(shape):
        box = page.locator(".ge-canvas").bounding_box()
        cx, cy, r = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, min(box["width"], box["height"]) * 0.3
        if shape == "curve":
            points = [(cx - r + 2 * r * i / 24, cy + r * 0.6 * math.sin(math.pi * i / 12)) for i in range(25)]
        else:  # around the sketch's triangle
            corners = [(cx, cy - r), (cx + r, cy + r * 0.8), (cx - r, cy + r * 0.8), (cx, cy - r)]
            points = [
                (ax + (bx - ax) * i / 8, ay + (by - ay) * i / 8)
                for (ax, ay), (bx, by) in zip(corners, corners[1:])
                for i in range(8)
            ] + [corners[-1]]
        drag(points)

    def close_inspector():
        close = page.locator(".inspector.open .insp-close")
        if close.count() and close.is_visible():
            click(".inspector.open .insp-close")

    def toast_text(tone=None):
        selector = f".toast.{tone}" if tone else ".toast"
        page.wait_for_selector(selector)
        text = page.inner_text(selector)
        page.click(selector)  # dismiss, so it covers nothing
        page.wait_for_timeout(150)
        return text

    def add_key(value):
        page.fill("[data-testid=key-input]", value)
        page.press("[data-testid=key-input]", "Enter")
        page.wait_for_timeout(200)

    def new_language(name, first):
        click(".empty-project" if first else ".rail-head .mini-add")
        page.fill(".modal input.input", name)
        click(".modal .btn.primary")
        page.wait_for_selector(f".project-row.on:has-text('{name}')")

    def project_rows():
        return page.locator(".project-row").count()

    def delete_my_data():
        click("[data-testid=about]")
        page.wait_for_selector("[data-testid=about-modal]")
        click("[data-testid=delete-data]")
        page.wait_for_selector("[data-testid=confirm]")
        with page.expect_navigation(wait_until="load"):
            page.click("[data-testid=confirm-ok]")
        page.wait_for_selector(".empty-state h1")

    def save_file(name):
        with page.expect_download() as download:
            click("[data-testid=save-file]")
        path = files / name
        download.value.save_as(str(path))
        return path

    def open_file(path):
        with page.expect_file_chooser() as chooser:
            click("[data-testid=open-file]")
        chooser.value.set_files(str(path))

    def tap(selector):
        """A tap (touch events) on the phone sizes, a click on the desktop."""
        if spec["mobile"]:
            page.tap(selector)
        else:
            page.click(selector)
        page.wait_for_timeout(180)

    def swipe_up(rect):
        """One finger up the middle of rect, slowing to a stop before it lifts, as a person does: a lift at full
        speed leaves a fling running, and Chrome takes the next tap as "stop the fling" instead of a tap."""
        x, y0, y1 = rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] * 0.8, rect["y"] + rect["height"] * 0.2
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y0}]})
        for i in range(1, 11):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y0 + (y1 - y0) * i / 10}]})
            page.wait_for_timeout(16)
        for _ in range(3):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x, "y": y1}]})
            page.wait_for_timeout(40)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(120)

    def help_state():
        return page.evaluate(JS_HELP)

    def help_round(r, label, close_by):
        """Help beside About: open it, read its shape, scroll it to the end, close it (button, or outside/Escape)."""
        bar = page.evaluate(
            "() => { const t = document.querySelector('.topbar'), h = document.querySelector('[data-testid=help]');"
            " return { next: h?.nextElementSibling?.dataset.testid, wide: t.scrollWidth - t.clientWidth,"
            " right: document.querySelector('[data-testid=about]').getBoundingClientRect().right } }"
        )
        smoke.check(f"{r}: Help sits beside About, inside the top bar",
                    bar["next"] == "about" and bar["wide"] <= 0 and bar["right"] <= spec["width"], json.dumps(bar))
        tap("[data-testid=help]")
        page.wait_for_selector("[data-testid=help-modal]")
        state = help_state()
        smoke.check(
            f"{r}: Help opens: Start here, What each area does, Troubleshooting",
            state["title"] == "Help" and state["sections"] == ["Start here", "What each area does", "Troubleshooting"]
            and all(state[part] == count for part, count in HELP_SHAPE.items()),
            json.dumps(state),
        )
        smoke.check(f"{r}: the Help panel fits the screen, starts at the top and takes the keyboard",
                    state["inView"] and state["wide"] <= 0 and state["top"] == 0 and state["max"] > 0 and state["focused"],
                    json.dumps(state))
        smoke.shot(page, f"{label}-1b-help")
        body = page.locator("[data-testid=help-body]").bounding_box()
        for _ in range(60):
            before = state["top"]
            if spec["mobile"]:
                swipe_up(body)
            else:
                page.mouse.move(body["x"] + body["width"] / 2, body["y"] + body["height"] / 2)
                page.mouse.wheel(0, 420)
                page.wait_for_timeout(260)
            state = help_state()
            if state["top"] >= state["max"] - 1 or state["top"] <= before:
                break
        smoke.check(f"{r}: Help scrolls to its last item ({'a finger' if spec['mobile'] else 'the wheel'})",
                    state["top"] >= state["max"] - 1 and state["lastShown"], json.dumps(state))
        smoke.shot(page, f"{label}-1c-help-end")
        if close_by == "button":
            tap("[data-testid=help-close]")
            page.wait_for_selector("[data-testid=help-modal]", state="detached")
            back = page.evaluate("() => document.activeElement?.dataset.testid ?? null")
            smoke.check(f"{r}: Help closes with Close, the keyboard back on its button", back == "help", str(back))
            return
        # Outside the panel: over a button underneath when one shows (the rail, beside a narrower panel), since a
        # panel that closes on the press lets the tap press that button too. Otherwise a corner of the dimmed page.
        spot = page.evaluate(JS_OUTSIDE_SPOT) or {"x": 4, "y": 4, "name": "a corner"}
        view = page.inner_text(".rail-nav button.on")
        chooser = []

        def on_chooser(opened):
            chooser.append(opened)

        page.on("filechooser", on_chooser)
        if spec["mobile"]:
            page.touchscreen.tap(spot["x"], spot["y"])
        else:
            page.mouse.click(spot["x"], spot["y"])
        page.wait_for_timeout(400)
        page.remove_listener("filechooser", on_chooser)
        smoke.check(
            f"{r}: Help closes with a {'tap' if spec['mobile'] else 'click'} outside it ({spot['name']}), and nothing "
            "underneath is pressed",
            not page.locator("[data-testid=help-modal]").count() and not page.locator(".modal").count() and not chooser
            and page.inner_text(".rail-nav button.on") == view,
            f"{page.locator('.modal').count()} modal(s), {len(chooser)} file chooser(s)",
        )
        if not spec["mobile"]:
            tap("[data-testid=help]")
            page.wait_for_selector("[data-testid=help-modal]")
            page.keyboard.press("Escape")
            page.wait_for_selector("[data-testid=help-modal]", state="detached")
            back = page.evaluate("() => document.activeElement?.dataset.testid ?? null")
            smoke.check(f"{r}: Escape closes Help, the keyboard back on its button", back == "help", str(back))

    def shows_examples(r, where, selector, examples):
        shown = page.evaluate(
            f"() => [...document.querySelectorAll({json.dumps(selector)})].map((e) => e.placeholder).filter(Boolean)"
        )
        missing = [text for text in examples if text not in shown]
        smoke.check(f"{r}: {where} show the example placeholders", shown and not missing, json.dumps(shown))

    for round_no in range(1, smoke.args.rounds + 1):
        r = f"{tag} r{round_no}"
        label = f"{size_name}-r{round_no}"
        page.goto(base + "/", wait_until="load")
        page.wait_for_selector(".app")
        if round_no == 1:
            response = urllib.request.urlopen(base + "/")
            csp = response.headers.get("Content-Security-Policy") or ""
            smoke.check(f"{r}: the page is served with the CSP", "default-src 'none'" in csp and "script-src 'self'" in csp, csp)
        if project_rows():
            delete_my_data()  # round 2 starts where round 1 ended: everything restored
        smoke.check(f"{r}: starts empty", project_rows() == 0 and page.is_visible(".empty-state h1"))
        smoke.check(f"{r}: the keep-a-file line shows", page.is_visible("[data-testid=keep-note]"))
        smoke.check(
            f"{r}: no laptop words, no sync or Update chip",
            not page.locator(".sync-chip, .update-chip").count()
            and "laptop" not in page.inner_text("body").lower(),
        )
        smoke.shot(page, f"{label}-1-empty")

        if smoke.args.with_help:
            # Help, as a first visitor finds it: opened, scrolled to the end, closed (round 2: from outside the panel).
            help_round(r, label, "button" if round_no == 1 else "outside")
        else:
            # Help is switched off in this build: no button, and About stays where it was.
            smoke.check(
                f"{r}: no Help button (switched off in this build), About still last in the top bar",
                not page.locator("[data-testid=help]").count()
                and page.evaluate("() => document.querySelector('[data-testid=about]')?.nextElementSibling?.tagName")
                == "INPUT",
            )

        # A language, and a letter drawn with curves.
        new_language(f"Test Script {round_no}", first=True)
        click(".lib-head button[title^='Draw']")
        page.wait_for_selector(".ge-canvas")
        stroke("curve")
        # Closing with ink asks in the app's own dialog; Keep drawing leaves it open.
        click(".ge-head .ge-x")
        page.wait_for_selector("[data-testid=confirm]")
        smoke.check(f"{r}: closing a drawing asks in the app's dialog", "Discard this drawing?" in page.inner_text("[data-testid=confirm]"))
        smoke.shot(page, f"{label}-2-confirm")
        click("[data-testid=confirm-cancel]")
        smoke.check(f"{r}: Keep drawing keeps the editor", page.is_visible(".ge-canvas"))
        smoke.shot(page, f"{label}-2-drawing")
        click(".ge-actions .btn.primary")
        page.wait_for_selector(".ge-canvas", state="detached")
        add_key("a")
        shows_examples(r, "a letter's details", ".inspector.open input, .inspector.open textarea", LETTER_EXAMPLES)
        close_inspector()

        # A picture: SVG refused, a renamed SVG refused, a raster sketch taken in, then Redraw over it.
        for bad in (svg, fake):
            with page.expect_file_chooser() as chooser:
                click(".lib-head button[title^='Import an image']")
            chooser.value.set_files(str(bad))
            text = toast_text("error")
            smoke.check(f"{r}: refuses {bad.name}", "PNG, JPEG, GIF, WebP, BMP or AVIF" in text, text)
        with page.expect_file_chooser() as chooser:
            click(".lib-head button[title^='Import an image']")
        chooser.value.set_files(str(sketch))
        page.wait_for_selector(".modal .btn.primary:has-text('Add symbol'):not([disabled])")
        click(".modal .btn.primary:has-text('Add symbol')")
        page.wait_for_selector(".insp-draw-buttons button:has-text('Redraw')")
        click(".insp-draw-buttons button:has-text('Redraw')")
        page.wait_for_selector(".ge-canvas")
        traced = page.evaluate("() => { const i = document.querySelector('.ge-trace'); return !!i && i.complete && i.naturalWidth > 0 }")
        smoke.check(f"{r}: Redraw shows the photo to trace over", traced)
        stroke("triangle")
        smoke.shot(page, f"{label}-3-redraw")
        click(".ge-actions .btn.primary")
        page.wait_for_selector(".ge-canvas", state="detached")
        page.wait_for_selector(".insp-draw-buttons button:has-text('Edit drawing')")
        add_key("b")
        before = page.evaluate(JS_ENTRIES)
        letters = [e for e in before["entries"] if not e["word"]]
        smoke.check(
            f"{r}: two letters with curves (one traced over the photo)",
            len(letters) == 2 and all(e["kind"] == "stroke" and e["vector"] for e in letters),
            json.dumps([(e["kind"], bool(e["vector"])) for e in letters]),
        )
        close_inspector()

        # A word from copies of the two letters.
        click("[data-testid=section-dictionary]")
        click("[data-testid=new-word]")
        page.wait_for_selector("[data-testid=word-maker]")
        tiles = page.locator("[data-testid=maker-grid] .maker-tile")
        smoke.check(f"{r}: the word picker offers both letters", tiles.count() == 2)
        tiles.nth(0).click()
        page.wait_for_timeout(150)
        tiles.nth(1).click()
        page.wait_for_timeout(150)
        click("[data-testid=maker-start]")
        page.wait_for_selector(".ge-canvas")
        click(".ge-actions .btn.primary")
        page.wait_for_selector(".ge-canvas", state="detached")
        add_key("ab")
        after = page.evaluate(JS_ENTRIES)
        words = [e for e in after["entries"] if e["word"]]
        same = {e["id"]: (e["vector"], e["revision"], e["updatedAt"]) for e in letters} == {
            e["id"]: (e["vector"], e["revision"], e["updatedAt"]) for e in after["entries"] if not e["word"]
        }
        smoke.check(f"{r}: a word made from copies, letters unchanged", len(words) == 1 and words[0]["vector"] and same)
        close_inspector()
        smoke.shot(page, f"{label}-4-dictionary")

        # Typing: letters by their keys, the word by its spelling.
        click(".rail-nav button:has-text('Canvas')")
        page.click(".type-bar input")
        page.keyboard.type("a b ab ", delay=60)
        page.wait_for_timeout(400)
        smoke.check(f"{r}: typing puts in two letters and the word", page.locator(".script-line .token").count() == 3)
        smoke.shot(page, f"{label}-5-canvas")
        tokens = page.evaluate(JS_ENTRIES)["samples"]
        kinds = {e["id"]: ("word" if e["word"] else e["keys"][0]) for e in after["entries"]}
        typed = [kinds.get(t.get("entryId"), "?") for t in (tokens[0] if tokens else []) if t["kind"] == "entry"]
        smoke.check(f"{r}: the sample holds a, b and the word", typed == ["a", "b", "word"], json.dumps(typed))
        shows_examples(r, "the Canvas sample fields", ".sample-fields input, .sample-fields textarea", SAMPLE_EXAMPLES)

        # The font, both spacings.
        click("[data-testid=export-font]")
        page.wait_for_selector("[data-testid=font-report]")
        fonts = {}
        for spacing in ("squares", "fitted"):
            click(f"[data-testid=font-{spacing}]")
            page.wait_for_timeout(500)
            with page.expect_download() as download:
                click("[data-testid=font-download]")
            path = files / download.value.suggested_filename
            download.value.save_as(str(path))
            fonts[spacing] = path.read_bytes()
            smoke.check(
                f"{r}: font download, {spacing}",
                path.name.endswith(f"-{spacing}.otf") and fonts[spacing][:4] == b"OTTO" and len(fonts[spacing]) > 1000,
                f"{path.name} {fonts[spacing][:4]!r} {len(fonts[spacing])}",
            )
        smoke.check(f"{r}: squares and fitted fonts differ", fonts["squares"] != fonts["fitted"])
        smoke.check(f"{r}: the font screen says computer, not laptop", "On a computer" in page.inner_text(".modal-font"))
        smoke.shot(page, f"{label}-6-font")
        click(".modal-font .btn.ghost:has-text('Close')")

        # Save to file, a second language, Save all projects.
        click(".rail-nav button:has-text('Library')")
        single = save_file(f"single-r{round_no}.conlang.json")
        saved = json.loads(single.read_text(encoding="utf-8"))
        smoke.check(f"{r}: Save to file", saved["project"]["name"] == f"Test Script {round_no}" and len(saved["entries"]) == 3)
        new_language(f"Second {round_no}", first=False)
        click("[data-testid=about]")
        page.wait_for_selector("[data-testid=about-modal]")
        smoke.shot(page, f"{label}-7-about")
        with page.expect_download() as download:
            click("[data-testid=save-all]")
        everything = files / download.value.suggested_filename
        download.value.save_as(str(everything))
        backup = json.loads(everything.read_text(encoding="utf-8"))
        smoke.check(
            f"{r}: Save all projects",
            backup.get("kind") == "conlang-studio-backup" and [p["project"]["name"] for p in backup["projects"]]
            == [f"Test Script {round_no}", f"Second {round_no}"] and everything.name.startswith("all-languages-"),
        )
        click("[data-testid=about-modal] .modal-actions .btn")

        # Delete my data: nothing left in this browser.
        delete_my_data()
        left = page.evaluate(JS_ENTRIES)
        storage = page.evaluate("() => localStorage.length + sessionStorage.length")
        smoke.check(f"{r}: Delete my data leaves nothing", project_rows() == 0 and not left["projects"] and not left["entries"] and storage == 0)

        # Files carrying an SVG picture are refused, and nothing is written.
        for mode in ("type", "bytes"):
            bad = files / f"crafted-{mode}.conlang.json"
            bad.write_text(json.dumps(crafted(single, mode)), encoding="utf-8")
            open_file(bad)
            text = toast_text("error")
            smoke.check(f"{r}: refuses a file with an SVG picture ({mode})", "not a PNG, JPEG" in text and project_rows() == 0, text)

        # Open file: everything back, field by field.
        open_file(single)
        page.wait_for_selector(f".project-row.on:has-text('Test Script {round_no}')")
        again = json.loads(save_file(f"single-r{round_no}-again.conlang.json").read_text(encoding="utf-8"))
        smoke.check(f"{r}: Open file brings it all back", normal(again) == normal(saved))
        smoke.shot(page, f"{label}-8-opened")

        # Delete again, then restore both from the all-projects file.
        delete_my_data()
        open_file(everything)
        page.wait_for_selector(f".project-row:has-text('Second {round_no}')")
        smoke.check(f"{r}: restore brings both languages back", project_rows() == 2)
        click(f".project-row:has-text('Test Script {round_no}')")
        restored = json.loads(save_file(f"restored-r{round_no}.conlang.json").read_text(encoding="utf-8"))
        smoke.check(f"{r}: the restored language matches", normal(restored) == normal(saved))

        # Opening a language that is already here asks first (the app's dialog); Cancel adds nothing.
        open_file(single)
        page.wait_for_selector("[data-testid=confirm]")
        smoke.check(f"{r}: 'already here' asks in the app's dialog", "already in this browser" in page.inner_text("[data-testid=confirm]"))
        click("[data-testid=confirm-cancel]")
        page.wait_for_timeout(300)
        smoke.check(f"{r}: Cancel adds no copy", project_rows() == 2)

        # Deleting a language goes through the app's dialog too.
        page.locator(f".project-row:has-text('Second {round_no}') .project-del").click()
        page.wait_for_selector("[data-testid=confirm]")
        click("[data-testid=confirm-ok]")
        page.wait_for_function("() => document.querySelectorAll('.project-row').length === 1")
        smoke.check(f"{r}: delete a language through the app's dialog", project_rows() == 1)
        smoke.shot(page, f"{label}-9-end")

    # Once per size: what the browser saw.
    manifest = cdp.send("Page.getAppManifest")
    smoke.check(f"{tag}: manifest has no errors", manifest.get("url", "").endswith("manifest.webmanifest") and not manifest.get("errors"),
                json.dumps(manifest.get("errors")))
    workers = page.evaluate("async () => (await navigator.serviceWorker.getRegistrations()).length + (navigator.serviceWorker.controller ? 1 : 0)")
    smoke.check(f"{tag}: no service worker", workers == 0 and not context.service_workers)
    smoke.check(f"{tag}: zero CSP violations", not csp_console, json.dumps(csp_console)[:400])
    http = [url for url in requests if url.startswith("http")]
    smoke.check(f"{tag}: no /api request", not any("/api" in url for url in http) and not any("/api" in p for p in server_log))
    smoke.check(f"{tag}: nothing goes to another host", all(urllib.parse.urlsplit(url).netloc == host for url in http),
                ", ".join(sorted({urllib.parse.urlsplit(url).netloc for url in http} - {host})))
    smoke.check(f"{tag}: no page or console errors", not errors and not console_errors, json.dumps(errors + console_errors)[:400])
    context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--url", help="test this live copy instead of serving dist-public/")
    parser.add_argument("--with-help", action="store_true",
                        help="the build has Help on (npm run build:public:help, the live copy); without this, Help "
                             "must be left out (npm run build:public)")
    parser.add_argument("--out", default=str(Path(tempfile.gettempdir()) / "conlang-public-smoke"))
    parser.add_argument("--rounds", type=int, default=2)
    parser.add_argument("--sizes", default=",".join(SIZES))
    args = parser.parse_args()
    smoke = Smoke(args)
    server, log = None, []
    if args.url:
        base = args.url.rstrip("/")
    else:
        if not (DIST / "index.html").is_file():
            sys.exit("dist-public/ is missing: run npm run build:public first")
        server, base = start_server(DIST, log)
    started = time.time()
    try:
        # Before any browser: Help's words are in the files the copy serves exactly when Help is expected.
        texts = served_texts(base if args.url else None)
        smoke.check(f"read the files {'the live copy' if args.url else 'dist-public'} serves ({len(texts)} files)",
                    bool(texts))
        found = sorted({marker for text in texts.values() for marker in HELP_MARKERS if marker in text})
        smoke.check("Help's words are in the files (Help on)" if args.with_help
                    else "Help's words are left out of the files (Help off)",
                    found == (sorted(HELP_MARKERS) if args.with_help else []), json.dumps(found))
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            for size in args.sizes.split(","):
                run_size(smoke, browser, base, size.strip(), log)
            browser.close()
    finally:
        if server:
            server.shutdown()
    failed = [item for item in smoke.results if not item[1]]
    report = {"base": base, "help": "on" if args.with_help else "off", "seconds": round(time.time() - started),
              "checks": len(smoke.results), "failed": failed, "screenshots": smoke.shots}
    (smoke.out / "smoke-report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"\n{len(smoke.results) - len(failed)}/{len(smoke.results)} checks passed in {report['seconds']} s. Screenshots: {smoke.out}")
    print("ALL PASS" if not failed else "FAILED:\n" + "\n".join(f"  - {name}: {detail}" for name, _, detail in failed))
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
