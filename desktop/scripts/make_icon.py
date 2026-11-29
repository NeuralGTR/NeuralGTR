# Makes the app icons from the web app's brand icon (web/src/app/icon.png): assets/icon.png (Linux packages, the
# tray), assets/icon-512.png (the Flatpak, Snap and AUR packages' menu icon, a standard icon theme size),
# assets/icon.ico (Windows) and assets/icon.icns (macOS, needs macOS's iconutil), on the macOS icon grid, an
# 824 px rounded square on a 1024 px canvas. Run: uv run --with pillow scripts/make_icon.py
import pathlib
import subprocess
import tempfile

from PIL import Image, ImageDraw

here = pathlib.Path(__file__).resolve().parent.parent
src = Image.open(here.parent / "web/src/app/icon.png").convert("RGBA")
size, body, radius = 1024, 824, 185
art = src.resize((body, body), Image.LANCZOS)
mask = Image.new("L", (body, body), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, body - 1, body - 1), radius=radius, fill=255)
icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
off = (size - body) // 2
icon.paste(art, (off, off), mask)
(here / "assets").mkdir(exist_ok=True)
icon.save(here / "assets/icon.png")
icon.resize((512, 512), Image.LANCZOS).save(here / "assets/icon-512.png")
icon.save(here / "assets/icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])

with tempfile.TemporaryDirectory() as tmp:
    iconset = pathlib.Path(tmp) / "icon.iconset"
    iconset.mkdir()
    for px in (16, 32, 128, 256, 512):
        icon.resize((px, px), Image.LANCZOS).save(iconset / f"icon_{px}x{px}.png")
        icon.resize((px * 2, px * 2), Image.LANCZOS).save(iconset / f"icon_{px}x{px}@2x.png")
    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(here / "assets/icon.icns")], check=True)
print("assets/icon.icns")
