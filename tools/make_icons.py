# Draws the extension icon: a white spade on a black terminal tile.
# run: python tools/make_icons.py
import math, os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), '..', 'icons')

def spade(cx, cy, size):
    """Polygon for a spade: an upside-down heart curve plus a flared stem."""
    pts = []
    for k in range(240):
        t = 2 * math.pi * k / 240
        x = 16 * math.sin(t) ** 3
        y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
        pts.append((cx + x * size / 34, cy + y * size / 34))  # +y flips the heart: point at top
    return pts

def draw(px):
    S = 8  # supersample for smooth edges
    W = px * S
    im = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    small = px <= 16
    pad = 0 if small else W * 0.04
    radius = W * (0.12 if small else 0.14)
    d.rounded_rectangle([pad, pad, W - pad - 1, W - pad - 1], radius=radius, fill=(0, 0, 0, 255))
    if not small:  # thin white terminal border
        bw = max(S, W * 0.035)
        inset = pad + W * 0.07
        d.rounded_rectangle([inset, inset, W - inset - 1, W - inset - 1], radius=radius * 0.55,
                            outline=(255, 255, 255, 255), width=int(bw))
    sz = W * (0.78 if small else 0.56)
    cx, cy = W / 2, W * (0.44 if small else 0.45)
    d.polygon(spade(cx, cy, sz), fill=(255, 255, 255, 255))
    # stem
    sw = sz * 0.07
    top = cy + sz * 0.12
    bot = cy + sz * (0.52 if small else 0.5)
    d.polygon([(cx - sw, top), (cx + sw, top), (cx + sz * 0.2, bot), (cx - sz * 0.2, bot)], fill=(255, 255, 255, 255))
    if px >= 48:  # blinking-cursor underscore, bottom right
        cw, ch = W * 0.12, max(S * 2, W * 0.035)
        x0, y0 = W - pad - W * 0.07 - W * 0.07 - cw, W - pad - W * 0.07 - W * 0.07 - ch
        d.rectangle([x0, y0, x0 + cw, y0 + ch], fill=(255, 255, 255, 255))
    return im.resize((px, px), Image.LANCZOS)

os.makedirs(OUT, exist_ok=True)
for px in (16, 32, 48, 128):
    draw(px).save(os.path.join(OUT, f'icon{px}.png'))
# a big preview sheet, only for looking at
sheet = Image.new('RGBA', (16 + 32 + 48 + 128 + 100, 148), (220, 220, 220, 255))
x = 20
for px in (16, 32, 48, 128):
    sheet.paste(draw(px), (x, 10 + 128 - px), draw(px))
    x += px + 20
sheet.save(os.path.join(OUT, '..', 'tools', 'icon-preview.png'))
print('ok')
