"""Build a Ruijie custom HTML upload. Keep the ZIP root and file types compatible."""
import base64
import json
import re
from pathlib import Path
import zipfile

base = Path(__file__).resolve().parent
target = base / "customHtml.zip"
config = (base / "loadConfig.json").read_text().strip()
settings = json.loads(config.removeprefix("loadConfig(").removesuffix(");"))
assert settings["post_url"] == "https://bitwifi.co.zw/"
assert settings["custom_html"]["login_options"] == ["voucher"]
css = (base / "css/index.css").read_text(encoding="utf-8")
for path, mime in [("dm-sans.woff2", "font/woff2"), ("../img/globe.webp", "image/webp")]:
    data = base64.b64encode((base / "css" / path).read_bytes()).decode()
    assert path in css
    css = css.replace(path, f"data:{mime};base64,{data}")
license_text = (base / "FONT-LICENSE.txt").read_text(encoding="utf-8")
css = f"/*! {license_text} */\n{css}"
entries = ["index.html", "loadConfig.json", "img/bit-mark.png", "js/index.js", "js/language.js"]
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for path in entries:
        archive.write(base / path, path)
    archive.writestr("css/index.css", css.encode("utf-8"))
with zipfile.ZipFile(target) as archive:
    assert archive.testzip() is None
    html = archive.read("index.html").decode()
    for asset in re.findall(r'(?:href|src)="\./([^"]+)"', html):
        assert asset in archive.namelist(), asset
    print(target, target.stat().st_size, "bytes", archive.namelist())
