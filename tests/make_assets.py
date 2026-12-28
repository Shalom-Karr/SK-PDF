"""Builds site/sample.pdf, the pictures of it, the icons and og.png. Run from the repository root: python tests/make_assets.py"""
import base64, io, pathlib
import pymupdf
from PIL import Image
from playwright.sync_api import sync_playwright

SITE = pathlib.Path("site")
font = base64.b64encode((SITE / "vendor/fonts/overpass-latin-wght-normal.woff2").read_bytes()).decode()
SAMPLE = """<style>
@font-face{font-family:O;src:url(data:font/woff2;base64,%s);font-weight:100 900}
@page{size:Letter;margin:0} @page wide{size:11in 8.5in;margin:0}
*{box-sizing:border-box;margin:0} body{font:16px/1.5 O;color:#22252b;-webkit-print-color-adjust:exact}
section{width:8.5in;height:11in;padding:.8in;break-after:page;position:relative;overflow:hidden}
.wide{page:wide;width:11in;height:8.5in} h1{font-size:92px;line-height:.9;font-weight:900;letter-spacing:-3px} h2{font-size:44px;font-weight:800;line-height:1.05;margin-bottom:26px}
table{width:100%%;border-collapse:collapse;font-size:19px} td{padding:13px 0;border-bottom:1.5px solid #22252b33} td:first-child{font-weight:700;width:130px}
li{margin:9px 0;font-size:18px} .line{border-bottom:1.5px solid #22252b;height:52px}
</style>
<section style="background:#f26a4b;color:#fff"><h1>Maple Street block party</h1><p style="font-size:30px;font-weight:600;margin-top:34px;line-height:1.25">Sunday, June 13<br>Noon until the lanterns go out</p>
<svg style="position:absolute;left:0;bottom:0;width:100%%" viewBox="0 0 816 470"><path d="M0 60Q408 200 816 60" stroke="#fff" stroke-width="4" fill="none"/><g fill="#ffd45c"><path d="M60 80l60 18-38 62zM330 128l62 4-34 60zM600 118l62-14-20 66z"/></g><g fill="#24555c"><path d="M195 109l62 12-36 60zM465 131l62-6-28 62zM700 95l60-18-16 66z"/></g><path d="M0 300h816v170H0z" fill="#24555c"/><path d="M90 300v-90h120v90M330 300V180l70-50 70 50v120M590 300v-90h130v90" fill="#fff"/></svg></section>
<section><h2>What happens when</h2><table><tr><td>12:00</td><td>Street closes to cars, tables go out</td></tr><tr><td>12:30</td><td>Lunch: bring a dish that feeds eight</td></tr><tr><td>1:30</td><td>Bike parade, ages three and up</td></tr><tr><td>2:15</td><td>Chalk contest in front of number 14</td></tr><tr><td>3:00</td><td>Tug of war, odd numbers against even</td></tr><tr><td>4:30</td><td>Pie table opens</td></tr><tr><td>6:00</td><td>Music on the porch of number 22</td></tr><tr><td>8:15</td><td>Lanterns</td></tr></table></section>
<section><h2>Where things are</h2><svg viewBox="0 0 660 720" style="width:100%%"><rect x="250" width="160" height="720" fill="#dfe3e6"/><path d="M330 10v700" stroke="#fff" stroke-width="6" stroke-dasharray="30 22"/><g fill="#24555c"><rect x="60" y="30" width="140" height="110"/><rect x="60" y="210" width="140" height="110"/><rect x="60" y="390" width="140" height="110"/><rect x="60" y="570" width="140" height="110"/></g><g fill="#f26a4b"><rect x="460" y="30" width="140" height="110"/><rect x="460" y="210" width="140" height="110"/><rect x="460" y="390" width="140" height="110"/><rect x="460" y="570" width="140" height="110"/></g><g fill="#fff" font-size="34" font-weight="800" text-anchor="middle"><text x="130" y="97">14</text><text x="130" y="277">16</text><text x="130" y="457">18</text><text x="130" y="637">20</text><text x="530" y="97">13</text><text x="530" y="277">15</text><text x="530" y="457">17</text><text x="530" y="637">19</text></g><g fill="#ffd45c"><rect x="285" y="180" width="90" height="180" rx="6"/><circle cx="330" cy="520" r="46"/></g><g font-size="22" font-weight="700" text-anchor="middle"><text x="330" y="278">Food</text><text x="330" y="527">Pies</text></g></svg></section>
<section class="wide" style="background:#fff6df"><h2>Ruth's lemonade for a crowd</h2><div style="display:flex;gap:70px"><ul style="flex:1;padding-left:20px"><li>16 lemons</li><li>3 cups of sugar</li><li>1 gallon of cold water</li><li>A handful of mint</li><li>More ice than you think</li></ul><ol style="flex:1.5;padding-left:20px"><li>Warm the sugar with three cups of water until it clears.</li><li>Squeeze the lemons and catch the seeds.</li><li>Stir everything together and taste it.</li><li>Pour over ice. Add the mint last.</li></ol></div></section>
<section style="break-after:auto"><h2>Helpers wanted</h2><p style="font-size:19px">I can help with the tables, the parade or the cleaning up. Please sign and drop this page at number 18.</p><div style="display:grid;grid-template-columns:1fr 1fr;gap:0 40px;margin-top:20px"><div class="line"></div><div class="line"></div><b>Name</b><b>House number</b></div><div style="margin-top:300px"><div class="line"></div><b>Signature</b></div></section>
""" % font

with sync_playwright() as pw:
    b = pw.chromium.launch()
    pg = b.new_page()
    pg.set_content(SAMPLE); pg.evaluate("document.fonts.ready")
    raw = pg.pdf(prefer_css_page_size=True, print_background=True)
    d = pymupdf.open("pdf", raw)
    d.set_metadata({"title": "Maple Street block party", "author": "", "producer": "", "creator": ""})
    d.save(SITE / "sample.pdf", garbage=4, deflate=True)
    for i in range(3):
        px = d[i].get_pixmap(dpi=77)
        Image.open(io.BytesIO(px.tobytes("png"))).resize((520, 673), Image.LANCZOS).save(SITE / f"img/sample-{i+1}.webp", quality=88)
    svg = (SITE / "favicon.svg").read_text()
    for n in (192, 512):
        pg.set_viewport_size({"width": n, "height": n})
        pg.set_content(f"<style>body{{margin:0;background:#24695b}}svg{{display:block;width:{n}px}}</style>{svg}")
        pg.screenshot(path=SITE / f"icon-{n}.png")
    img = lambda i: "data:image/webp;base64," + base64.b64encode((SITE / f"img/sample-{i}.webp").read_bytes()).decode()
    pg.set_viewport_size({"width": 1200, "height": 630})
    pg.set_content(f"""<style>@font-face{{font-family:O;src:url(data:font/woff2;base64,{font});font-weight:100 900}}
    body{{margin:0;width:1200px;height:630px;overflow:hidden;color:#fff;font-family:O;background:linear-gradient(#ffffff1c 2px,#0000 2px) 0 0/120px 120px,linear-gradient(90deg,#ffffff1c 2px,#0000 2px) 0 0/120px 120px,linear-gradient(#ffffff1c 1px,#0000 1px) 0 0/24px 24px,linear-gradient(90deg,#ffffff1c 1px,#0000 1px) 0 0/24px 24px,#24695b}}
    img{{position:absolute;height:500px;box-shadow:0 14px 34px #0006}} h1{{position:absolute;left:64px;top:120px;margin:0;font-size:84px;line-height:.98;font-weight:900;letter-spacing:-3px;width:560px}} p{{position:absolute;left:68px;top:325px;font-size:31px;line-height:1.3;width:500px;margin:0}}</style>
    <img src="{img(3)}" style="left:880px;top:96px;rotate:10deg"><img src="{img(2)}" style="left:760px;top:74px;rotate:2deg"><img src="{img(1)}" style="left:632px;top:88px;rotate:-7deg"><h1>Visual PDF Editor</h1><p>Merge, reorder, mark up and sign. Your files stay on your device.</p>""")
    pg.evaluate("document.fonts.ready"); pg.wait_for_timeout(300)
    pg.screenshot(path=SITE / "og.png")
    b.close()
print("pages", len(d))
