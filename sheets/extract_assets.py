"""Extract embedded fonts and exercise posters from SpinLab.html into assets/."""
import base64
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML_PATH = ROOT / "SpinLab.html"
ASSETS = ROOT / "assets"
FONTS = ASSETS / "fonts"


def main():
    FONTS.mkdir(parents=True, exist_ok=True)
    html = HTML_PATH.read_text(encoding="utf-8")

    # Extract DM Sans woff fonts (400 and 700)
    font_matches = re.findall(
        r"font-weight:(\d+);src:url\(data:font/woff;base64,([^)]+)\)", html
    )
    if len(font_matches) < 2:
        raise RuntimeError(f"Expected 2 embedded fonts, found {len(font_matches)}")
    for weight, b64 in font_matches:
        out = FONTS / f"dm-sans-{weight}.woff"
        out.write_bytes(base64.b64decode(b64))
        print(f"Wrote {out.relative_to(ROOT)} ({out.stat().st_size:,} bytes)")

    # Extract posterA and posterB PNGs
    img_matches = re.findall(
        r'id="(poster[AB])"[^>]*href="data:image/png;base64,([^"]+)"', html
    )
    if len(img_matches) < 2:
        raise RuntimeError(f"Expected 2 embedded posters, found {len(img_matches)}")
    for name, b64 in img_matches:
        out = ASSETS / f"{name}.png"
        out.write_bytes(base64.b64decode(b64))
        print(f"Wrote {out.relative_to(ROOT)} ({out.stat().st_size:,} bytes)")

    # Generate crisp SVG app icon (used for favicon and PWA icons)
    svg_icon = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="#112439"/>
  <g transform="translate(56 56) scale(9.52)">
    <path d="M8 10C14 2 29 1 35 9S37 25 31 30Q17 41 8 30T8 10" fill="#008f7f"/>
    <path d="M2 25Q14 32 40 10M7 34Q22 40 38 19" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/>
    <circle cx="27" cy="12" r="4.3" fill="#d4fc68"/>
  </g>
</svg>
"""
    icon_svg = ASSETS / "icon.svg"
    icon_svg.write_text(svg_icon, encoding="utf-8")
    print(f"Wrote {icon_svg.relative_to(ROOT)} ({icon_svg.stat().st_size:,} bytes)")

    # Try generating PNG icons if Pillow is available, otherwise pure-Python PNG fallback
    try:
        from PIL import Image, ImageDraw
        for size in (192, 512):
            img = Image.new("RGBA", (size, size), (17, 36, 57, 255))
            d = ImageDraw.Draw(img)
            pad = int(size * 0.14)
            d.ellipse([pad, pad, size - pad, size - pad], fill=(0, 143, 127, 255))
            # Ball
            bx = int(size * 0.64)
            by = int(size * 0.30)
            br = int(size * 0.10)
            d.ellipse([bx - br, by - br, bx + br, by + br], fill=(212, 252, 104, 255))
            # Motion arc
            d.arc([int(size * 0.12), int(size * 0.35), int(size * 0.86), int(size * 0.85)], 190, 350, fill=(255, 255, 255, 255), width=max(6, size // 28))
            out = ASSETS / f"icon-{size}.png"
            img.save(out, "PNG")
            print(f"Wrote {out.relative_to(ROOT)} ({out.stat().st_size:,} bytes)")
    except ImportError:
        import struct, zlib
        def make_png(size):
            # Clean anti-aliased-free minimal geometric PNG icon (dark navy bg, teal circle, lime ball)
            cx, cy, r = size * 0.48, size * 0.54, size * 0.34
            bx, by, br = size * 0.66, size * 0.30, size * 0.10
            raw = bytearray()
            for y in range(size):
                raw.append(0)
                for x in range(size):
                    db = (x - bx) ** 2 + (y - by) ** 2
                    dc = (x - cx) ** 2 + (y - cy) ** 2
                    if db <= br * br:
                        raw.extend((212, 252, 104, 255))
                    elif dc <= r * r:
                        # White swoosh band
                        band = abs((y - size * 0.62) + (x - size * 0.5) * 0.42)
                        if band < size * 0.032:
                            raw.extend((255, 255, 255, 255))
                        else:
                            raw.extend((0, 138, 123, 255))
                    else:
                        raw.extend((17, 36, 57, 255))
            def chunk(tag, data):
                return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
            ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
            return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")

        for size in (192, 512):
            out = ASSETS / f"icon-{size}.png"
            out.write_bytes(make_png(size))
            print(f"Wrote {out.relative_to(ROOT)} ({out.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
