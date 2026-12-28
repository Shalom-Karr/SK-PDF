"""Drives the editor in Chromium and reads every saved file back with PyMuPDF and pypdf.
Run from the repository root: python tests/test_app.py [name ...]
Needs: pip install playwright pymupdf pypdf pillow; playwright install chromium"""
import io, os, sys, tempfile, time, traceback, zipfile
from pathlib import Path

import pymupdf
import pypdf
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).parent))
import serve

URL = serve.start()
T = Path(tempfile.mkdtemp(prefix="skpdf-"))
A4, LETTER = (595, 842), (612, 792)


def make(name, n, size=A4, rot=(), crop=None, **kw):
    d = pymupdf.open()
    for i in range(n):
        p = d.new_page(width=size[0], height=size[1])
        p.insert_text((60, 90), f"{name} {i + 1}", fontsize=28)
        p.draw_rect(pymupdf.Rect(60, 120, 200, 180), fill=(0.2, 0.5, 0.8))
        if crop:
            p.set_cropbox(pymupdf.Rect(crop))
        if rot:
            p.set_rotation(rot[i % len(rot)])
    d.save(T / f"{name}.pdf", **kw)


def fixtures():
    make("alpha", 3, rot=(0, 90, 0))
    make("beta", 5, LETTER)
    make("gamma", 4, rot=(0, 90, 180, 270))
    make("cropped", 4, rot=(0, 90, 180, 270), crop=(40, 50, 500, 700))
    for name, enc in (("aes256", pymupdf.PDF_ENCRYPT_AES_256), ("aes128", pymupdf.PDF_ENCRYPT_AES_128), ("rc4", pymupdf.PDF_ENCRYPT_RC4_128)):
        make(name, 2, encryption=enc, user_pw="open", owner_pw="own")
    make("limits", 2, encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="", owner_pw="own")
    make("long", 1500)
    (T / "damaged.pdf").write_bytes(b"%PDF-1.4\nnot really a pdf")
    (T / "renamed.pdf").write_bytes(b"hello")
    (T / "empty.pdf").write_bytes(b"")
    (T / "notes.txt").write_text("hi")
    b = (T / "beta.pdf").read_bytes()
    (T / "short.pdf").write_bytes(b[: int(len(b) * 0.7)])
    im = Image.new("RGB", (800, 500), (240, 200, 120))
    ImageDraw.Draw(im).rectangle((0, 0, 200, 100), fill=(200, 30, 60))
    for e in ("jpg", "png", "webp"):
        im.save(T / f"photo.{e}")
    ex = Image.Exif()
    ex[274] = 6
    im.save(T / "sideways.jpg", exif=ex)
    d = pymupdf.open()
    p = d.new_page()
    w = pymupdf.Widget()
    w.field_name, w.field_type, w.rect, w.field_value = "name", pymupdf.PDF_WIDGET_TYPE_TEXT, pymupdf.Rect(60, 60, 300, 90), "Filled answer"
    p.add_widget(w)
    d.save(T / "form.pdf")


class App:
    def __init__(self, browser, w=1366, h=800, **kw):
        self.ctx = browser.new_context(viewport={"width": w, "height": h}, **kw)
        self.pg = self.ctx.new_page()
        self.pg.set_default_timeout(15000)
        self.errors = []
        self.pg.on("pageerror", lambda e: self.errors.append(str(e)))
        self.pg.on("console", lambda m: m.type == "error" and self.errors.append(m.text))
        self.pg.goto(URL)
        self.pg.wait_for_selector("body[data-ready]")

    def open(self, *names, wait=True):
        before = self.count()
        self.pg.set_input_files("#files", [str(T / n) for n in names])
        if wait:
            self.pg.wait_for_function("n => document.querySelectorAll('.card').length > n && !document.querySelector('#busy').open", arg=before)

    def count(self):
        return self.pg.locator(".card").count()

    def names(self):
        return [t.replace("page ", "").replace(".pdf", "") for t in self.pg.locator(".under span").all_text_contents()]

    def act(self, a):
        self.pg.evaluate("a => document.querySelector(`[data-act=${a}]`).click()", a)

    def confirm(self, button):
        self.pg.click(button)
        self.pg.wait_for_timeout(100)

    def card(self, i):
        return self.pg.locator(".card").nth(i - 1)

    def edit(self, i):
        self.card(i).locator(".edit").click()
        self.pg.wait_for_function("() => document.querySelector('#paper canvas').width > 100")
        self.pg.wait_for_timeout(250)

    def tool(self, t):
        self.pg.click(f"[data-tool={t}]")

    def save(self, act="save", confirm=None):
        with self.pg.expect_download(timeout=60000) as d:
            self.act(act)
            if confirm:
                self.pg.click(confirm)
        f = T / f"out{time.time_ns()}"
        d.value.save_as(f)
        self.name = d.value.suggested_filename
        return f

    def pdf(self, **kw):
        f = self.save(**kw)
        pypdf.PdfReader(f).pages[0].extract_text()
        return pymupdf.open(f, filetype="pdf")

    def drag(self, a, b, steps=12):
        m = self.pg.mouse
        m.move(*a); m.down(); m.move(*b, steps=steps); m.up()

    def drag_card(self, a, b):
        """Slow enough for the other pages to slide out of the way."""
        m = self.pg.mouse
        m.move(*a); m.down(); m.move(a[0] + 12, a[1] + 4, steps=3); m.move(*b, steps=15)
        self.pg.wait_for_timeout(300); m.move(b[0] + 6, b[1], steps=4); self.pg.wait_for_timeout(300)
        m.up(); self.pg.wait_for_timeout(300)

    def at(self, fx, fy):
        r = self.pg.locator("#paper").bounding_box()
        return r["x"] + r["width"] * fx, r["y"] + r["height"] * fy

    def toasts(self):
        t = " | ".join(self.pg.locator(".toast p").all_inner_texts())
        self.pg.evaluate("document.querySelectorAll('.toast').forEach(t => t.remove())")
        return t


def first(d):
    return [p.get_text().split("\n")[0] for p in d]


def pixel(page, fx, fy):
    px = page.get_pixmap()
    return px.pixel(int(px.width * fx), int(px.height * fy))


def near(a, b, tol=30):
    assert all(abs(x - y) <= tol for x, y in zip(a, b)), (a, b)


def same_look(app, page, max_diff=9):
    """The editor canvas and the saved page must look alike."""
    raw = app.pg.evaluate("document.querySelector('#paper canvas').toDataURL('image/png')").split(",")[1]
    import base64
    a = Image.open(io.BytesIO(base64.b64decode(raw))).convert("L")
    rot = int(app.pg.evaluate("(() => { const m = new DOMMatrix(getComputedStyle(document.querySelector('#paper > div')).transform); return Math.round(Math.atan2(m.b, m.a) * 180 / Math.PI) })()"))
    a = a.rotate(-rot, expand=True)
    px = page.get_pixmap(dpi=100)
    b = Image.frombytes("RGB", (px.width, px.height), px.samples).convert("L")
    a, b = a.resize((60, 80), Image.BOX), b.resize((60, 80), Image.BOX)
    worst = max(abs(x - y) for x, y in zip(a.tobytes(), b.tobytes()))
    diff = sum(abs(x - y) for x, y in zip(a.tobytes(), b.tobytes())) / 4800
    assert diff < max_diff / 3 and worst < 90, (diff, worst)


def test_merge_and_arrange(app):
    app.open("alpha.pdf", "beta.pdf", "photo.jpg", "photo.png", "photo.webp", "sideways.jpg")
    assert app.count() == 12
    d = app.pdf()
    assert first(d)[:8] == [f"alpha {i}" for i in (1, 2, 3)] + [f"beta {i}" for i in range(1, 6)]
    assert [p.rotation for p in d][:3] == [0, 90, 0]
    near(pixel(d[8], 0.1, 0.1), (200, 30, 60)); near(pixel(d[10], 0.1, 0.1), (200, 30, 60))
    assert d[11].rect.height > d[11].rect.width
    near(pixel(d[11], 0.9, 0.1), (200, 30, 60))
    app.card(1).click()
    app.act("right"); app.act("right"); app.act("right")
    app.act("copy")
    assert app.count() == 13
    app.act("left")
    d = app.pdf()
    assert [p.rotation for p in d][:3] == [270, 180, 90] and first(d)[:3] == ["alpha 1", "alpha 1", "alpha 2"]
    for _ in range(5):
        app.pg.keyboard.press("Control+z")
    assert app.count() == 12 and app.pdf()[0].rotation == 0
    assert app.pg.locator("[data-act=undo]").is_enabled()
    for _ in range(5):
        app.pg.keyboard.press("Control+y")
    assert app.count() == 13 and [p.rotation for p in app.pdf()][:2] == [270, 180]
    app.pg.keyboard.press("Control+a"); app.pg.keyboard.press("Delete")
    assert app.count() == 0 and app.pg.locator("#nopages").is_visible()
    app.act("undo")
    assert app.count() == 13


def test_drag_and_keys(app):
    app.open("beta.pdf")
    app.pg.wait_for_timeout(1000)
    box = lambda i: app.card(i).locator(".sheet").bounding_box()
    mid = lambda b, f=0.5: (b["x"] + b["width"] * f, b["y"] + b["height"] / 2)
    app.drag_card(mid(box(1)), mid(box(3), 0.8))
    assert app.names()[:3] == ["2, beta", "3, beta", "1, beta"], app.names()
    app.card(1).click(); app.card(2).click(modifiers=["Control"])
    app.drag_card(mid(box(1)), mid(box(5), 0.8))
    assert [n[0] for n in app.names()] == list("14523"), app.names()
    app.act("undo")
    assert [n[0] for n in app.names()] == list("23145")
    app.card(5).click(); app.pg.keyboard.press("Alt+Home")
    assert [n[0] for n in app.names()] == list("52314")
    app.pg.keyboard.press("Alt+ArrowRight"); app.pg.keyboard.press("Shift+ArrowRight"); app.pg.keyboard.press("Alt+ArrowRight")
    assert [n[0] for n in app.names()] == list("21534"), app.names()
    app.pg.keyboard.press("r")
    assert [p.rotation for p in app.pdf()] == [0, 0, 90, 90, 0]
    app.act("original")
    app.pg.fill("#rangetext", "2-3, 5"); app.pg.press("#rangetext", "Enter")
    d = app.pdf(act="extract")
    assert first(d) == ["beta 2", "beta 3", "beta 5"] and "3 pages" in app.name
    app.act("moveto"); app.pg.fill("#place-no", "1"); app.confirm("#moveto .main")
    assert first(app.pdf()) == ["beta 2", "beta 3", "beta 5", "beta 1", "beta 4"]
    app.act("reverse"); app.act("blank")
    assert app.count() == 6
    app.act("byname")
    m = app.pg.locator("#mat").bounding_box(); app.toasts()
    app.drag((m["x"] + m["width"] - 60, m["y"] + m["height"] - 40), (m["x"] + 3, m["y"] + 3))
    assert app.pg.inner_text("#count").startswith("6 of 6")
    app.card(2).click(button="right")
    app.pg.click("#pagemenu [data-act=delete]")
    assert app.count() == 0


def test_split(app):
    app.open("beta.pdf")
    app.act("split"); app.pg.fill("#every", "2")
    assert "3 files" in app.pg.inner_text("#parts")
    with app.pg.expect_download() as dl:
        app.pg.click("#split .main")
    z = zipfile.ZipFile(dl.value.path())
    assert z.testzip() is None and z.namelist() == ["beta pages 1-2.pdf", "beta pages 3-4.pdf", "beta page 5.pdf"], z.namelist()
    assert first(pymupdf.open("pdf", z.read("beta pages 3-4.pdf"))) == ["beta 3", "beta 4"]
    app.act("split"); app.pg.fill("#at", "2, 4")
    with app.pg.expect_download() as dl:
        app.pg.click("#split .main")
    assert [len(pymupdf.open("pdf", zipfile.ZipFile(dl.value.path()).read(n))) for n in zipfile.ZipFile(dl.value.path()).namelist()] == [1, 2, 2]
    app.card(1).click(); app.act("halve")
    d = app.pdf()
    assert len(d) == 6 and tuple(d[0].rect[2:]) == (306, 792) and tuple(d[1].rect[2:]) == (306, 792)


def text_at(app, fx, fy, words):
    app.tool("text")
    app.pg.mouse.click(*app.at(fx, fy))
    app.pg.keyboard.type(words)
    app.pg.wait_for_timeout(150)


def every_kind(app, name):
    """All additions on pages turned in the file (0, 90, 180, 270) and again by the user."""
    app.open(name)
    app.card(2).click(); app.act("right")
    app.card(3).click(); app.act("left")
    for i in range(1, 5):
        app.edit(i)
        text_at(app, 0.3, 0.5, "Plain words")
        app.tool("mark"); app.drag(app.at(0.1, 0.6), app.at(0.5, 0.7))
        app.tool("ink"); app.drag(app.at(0.2, 0.75), app.at(0.8, 0.85))
        app.tool("select"); app.pg.mouse.click(*app.at(0.97, 0.03)); app.pg.wait_for_timeout(200)
        d = app.pdf()
        p = d[i - 1]
        same_look(app, p)
        assert "Plain words" in p.get_text()
        near(pixel(p, 0.45, 0.62), (255, 225, 77))
        # Text reads left to right on the page as shown, and starts where it was clicked.
        s = next(s for b in p.get_text("dict")["blocks"] if b["type"] == 0 for l in b["lines"] for s in l["spans"] if "Plain" in s["text"])
        q = pymupdf.Point(s["origin"]) * p.rotation_matrix
        assert abs(q.x / p.rect.width - 0.3) < 0.03 and abs(q.y / p.rect.height - 0.5) < 0.03, (i, q, p.rect)
        app.pg.click("#back")


def test_additions_on_turned_pages(app):
    every_kind(app, "gamma.pdf")


def test_additions_on_cropped_pages(app):
    every_kind(app, "cropped.pdf")


def test_text(app):
    app.open("alpha.pdf")
    app.edit(1)
    text_at(app, 0.2, 0.4, "First line")
    app.pg.keyboard.press("Enter"); app.pg.keyboard.type("Caf\u00e9 \u20ac5 \u2013 \u201cok\u201d")
    app.pg.select_option("[data-f=font]", "Times"); app.pg.click("[data-f=bold]"); app.pg.click("[data-f=italic]")
    app.pg.fill("[data-f=size]", "30"); app.pg.fill("[data-f=color]", "#cc0000"); app.pg.click("#toall")
    app.pg.click("[data-at=tc]")
    d = app.pdf()
    for p in d:
        assert "First line" in p.get_text() and "Caf\u00e9 \u20ac5 \u2013 \u201cok\u201d" in p.get_text(), p.get_text()
    s = [s for b in d[0].get_text("dict")["blocks"] for l in b.get("lines", []) for s in l["spans"] if "First" in s["text"]][0]
    assert s["font"] == "Times-BoldItalic" and abs(s["size"] - 30) < 0.1 and s["color"] == 0xCC0000, s
    text_at(app, 0.2, 0.7, "\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd 123")
    app.pg.keyboard.press("Escape"); app.pg.wait_for_timeout(100)
    app.pg.mouse.click(*app.at(0.97, 0.97))
    app.pg.wait_for_timeout(200)
    d = app.pdf()
    assert d[0].get_images() and "\u05e9" not in d[0].get_text()
    same_look(app, d[0])
    n = app.pg.locator("#things button").count()
    text_at(app, 0.5, 0.2, "")
    app.tool("select")
    assert app.pg.locator("#things button").count() == n


def test_signature_picture_stamp(app):
    app.open("beta.pdf")
    app.card(1).click(); app.act("right")
    app.edit(1)
    app.pg.click("#signature")
    r = app.pg.locator("#pad").bounding_box()
    app.drag((r["x"] + 60, r["y"] + 100), (r["x"] + 400, r["y"] + 60)); app.drag((r["x"] + 200, r["y"] + 40), (r["x"] + 260, r["y"] + 140))
    app.pg.click("#place")
    assert app.pg.locator("#things button").inner_text() == "Signature"
    app.pg.set_input_files("#picture", str(T / "photo.png"))
    app.pg.wait_for_function("() => document.querySelectorAll('#things button').length === 2")
    b = app.pg.locator("#selbox").bounding_box()
    app.drag((b["x"] + b["width"] / 2, b["y"] + b["height"] / 2), app.at(0.3, 0.3))
    g = app.pg.locator("[data-grip=size]").bounding_box()
    app.drag((g["x"] + 22, g["y"] + 22), (g["x"] - 60, g["y"] - 40))
    app.pg.fill("#angle", "30")
    app.pg.click("#tools [data-menu='#stamps']"); app.pg.click("[data-stamp=PAID]")
    app.pg.wait_for_timeout(200)
    d = app.pdf()
    same_look(app, d[0])
    assert "PAID" in d[0].get_text() and len(d[0].get_images()) == 1 and d[0].rotation == 90
    app.pg.keyboard.press("Control+d")
    assert app.pg.locator("#things button").count() == 4
    app.pg.keyboard.press("ArrowDown"); app.pg.keyboard.press("Delete")
    assert app.pg.locator("#things button").count() == 3
    for _ in range(3):
        app.act("undo")
    assert app.pg.locator("#things button").count() == 3


def test_crop_and_picture_settings(app):
    app.open("gamma.pdf", "photo.jpg")
    for i in range(1, 5):
        app.edit(i)
        app.tool("crop"); app.pg.wait_for_timeout(150)
        app.drag(app.at(0.05, 0.02), app.at(0.6, 0.4))
        app.tool("select"); app.pg.wait_for_timeout(300)
        d = app.pdf(); p = d[i - 1]
        full = A4 if i % 2 else A4[::-1]
        assert abs(p.rect.width - full[0] * 0.55) < 6 and abs(p.rect.height - full[1] * 0.38) < 6, p.rect
        app.pg.click("#back")
    app.edit(5)
    app.pg.locator("#br").fill("50"); app.pg.wait_for_timeout(400)
    near(pixel(app.pdf()[4], 0.1, 0.1), (100, 15, 30))
    near(app.pg.evaluate("[...document.querySelector('#paper canvas').getContext('2d').getImageData(20, 20, 1, 1).data]"), (100, 15, 30))


def test_document_settings(app):
    app.open("alpha.pdf", "beta.pdf")
    app.act("numbers"); app.pg.select_option("#n-format", "page"); app.pg.fill("#n-start", "5"); app.confirm("#numbers .main")
    app.act("about"); app.pg.fill("#m-title", "\u05e9\u05dc\u05d5\u05dd title"); app.pg.fill("#m-author", "A"); app.confirm("#about .main")
    d = app.pdf()
    for i, p in enumerate(d):
        w = p.search_for(f"Page {i + 5} of 12")
        assert len(w) == 1, (i, p.get_text())
        q = w[0] * p.rotation_matrix
        assert abs((q.x0 + q.x1) / 2 - p.rect.width / 2) < 3 and q.y0 > p.rect.height - 45, (i, q)
    assert d.metadata["title"] == "\u05e9\u05dc\u05d5\u05dd title" and d.metadata["author"] == "A", ascii(d.metadata)
    app.act("password"); app.pg.fill("#pw1", "se\u00e7ret"); app.pg.fill("#pw2", "x"); app.confirm("#lock .main")
    app.pg.wait_for_selector("#pwbad:visible")
    app.pg.fill("#pw2", "se\u00e7ret"); app.confirm("#lock .main")
    f = app.save()
    d = pymupdf.open(f, filetype="pdf")
    assert d.needs_pass and not d.authenticate("no") and d.authenticate("se\u00e7ret") and len(d) == 8 and "AES" in d.metadata["encryption"]
    r = pypdf.PdfReader(f)
    assert r.is_encrypted and r.decrypt("se\u00e7ret") and "alpha 1" in r.pages[0].extract_text()


def test_locked_and_broken_files(app):
    for i, name in enumerate(("aes256", "aes128", "rc4")):
        app.open(f"{name}.pdf", wait=False)
        app.pg.fill("#unlockpw", "wrong"); app.pg.click("#unlock .main")
        app.pg.wait_for_selector("#wrong:visible")
        app.pg.fill("#unlockpw", "open"); app.pg.click("#unlock .main")
        app.pg.wait_for_function("n => document.querySelectorAll('.card').length === n", arg=(i + 1) * 2)
    app.open("aes256.pdf", wait=False); app.pg.click("#unlock [data-close]"); app.pg.wait_for_selector(".toast")
    assert "needs its password" in app.toasts()
    app.open("limits.pdf"); assert "limits set by its author" in app.toasts()
    for f, say in (("damaged.pdf", "is damaged"), ("renamed.pdf", "is damaged"), ("empty.pdf", "empty file"), ("notes.txt", "not a PDF or a picture")):
        app.open(f, wait=False); app.pg.wait_for_selector(".toast")
        t = app.toasts(); assert say in t, t
    app.open("short.pdf"); assert "damaged but could be opened" in app.toasts()
    app.open("form.pdf"); assert "is a form" in app.toasts()
    d = app.pdf()
    assert not d.needs_pass and first(d)[:6] == ["aes256 1", "aes256 2", "aes128 1", "aes128 2", "rc4 1", "rc4 2"]
    assert "Filled answer" in d[-1].get_text()
    app.errors.clear()  # opening damaged files logs the reason


def test_keeping_work(app):
    app.open("beta.pdf", "photo.png")
    app.edit(1); text_at(app, 0.3, 0.3, "Kept words"); app.pg.click("#back")
    app.card(2).click(); app.act("delete")
    app.pg.wait_for_timeout(1200)
    app.pg.reload(); app.pg.wait_for_selector("#again:visible")
    assert "5 pages" in app.pg.inner_text("#lastname")
    app.pg.click("#resume"); app.pg.wait_for_function("() => document.querySelectorAll('.card').length === 5")
    d = app.pdf()
    assert first(d)[1] == "beta 3" and "Kept words" in d[0].get_text()
    app.act("over"); app.confirm("#over .main"); app.pg.wait_for_selector("#start:visible"); app.pg.wait_for_timeout(300)
    app.pg.reload(); app.pg.wait_for_selector("body[data-ready]")
    assert not app.pg.locator("#again").is_visible()


def test_long_file(app):
    app.pg.evaluate("""() => { window.worst = 0; let t = performance.now(); setInterval(() => { const n = performance.now(); worst = Math.max(worst, n - t); t = n; }, 20); }""")
    t = time.time(); app.open("long.pdf"); opened = time.time() - t
    app.pg.evaluate("document.querySelector('#mat').scrollTo(0, 1e6)")
    app.pg.wait_for_function("() => document.querySelector('.card:last-child canvas').width > 50")
    app.act("reverse"); app.act("all"); app.act("right")
    t = time.time(); d = app.pdf(); saved = time.time() - t
    assert len(d) == 1500 and d[0].get_text().startswith("long 1500") and d[0].rotation == 90
    worst = app.pg.evaluate("worst")
    print(f"    1,500 pages: opened {opened:.1f} s, saved {saved:.1f} s, longest pause {worst:.0f} ms", end=" ")
    assert worst < 1500
    app.act("undo"); app.act("save"); app.pg.click("#stop")
    assert not app.pg.locator("#busy").is_visible() and app.pdf().page_count == 1500


def test_nothing_leaves(app):
    seen = []
    app.pg.on("request", lambda r: seen.append((r.method, r.url)))
    app.open("alpha.pdf"); app.pdf()
    assert all(m == "GET" and (u.startswith(URL) or u.startswith("blob:")) for m, u in seen), seen
    app.pg.evaluate("fetch('https://example.com/').catch(() => {})"); app.pg.wait_for_timeout(200)
    assert any("Content Security Policy" in e for e in app.errors)
    app.errors.clear()


def main():
    fixtures()
    wanted = sys.argv[1:]
    bad = 0
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        for name, fn in [(k, v) for k, v in globals().items() if k.startswith("test_") and (not wanted or k[5:] in wanted)]:
            app = App(browser)
            try:
                fn(app)
                assert not app.errors, app.errors
                print("ok  ", name, flush=True)
            except Exception:
                bad += 1
                app.pg.screenshot(path=T / f"{name}.png")
                print("FAIL", name, T / f"{name}.png", app.errors[:3], app.toasts()[:200], traceback.format_exc()[-900:], flush=True)
            app.ctx.close()
        browser.close()
    sys.stdout.flush()
    os._exit(bad > 0)


if __name__ == "__main__":
    main()
