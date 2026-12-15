# Генерує іконки застосунку (власний дизайн: проявочний бачок — коло з трьома смугами тонів).
from PIL import Image, ImageDraw
import sys
def icon(n, pad=0.0):
    s = n * 4
    im = Image.new('RGB', (s, s), (28, 28, 28))
    d = ImageDraw.Draw(im)
    m = int(s * (0.2 + pad))
    d.ellipse([m, m, s - m, s - m], fill=(235, 235, 235))
    # три тональні смуги (тіні/середні/світлі)
    w = s - 2 * m
    for i, g in enumerate([(60, 60, 60), (128, 128, 128), (200, 200, 200)]):
        x0 = m + int(w * (0.22 + i * 0.2)); x1 = x0 + int(w * 0.16)
        d.rectangle([x0, m + int(w * 0.25), x1, s - m - int(w * 0.25)], fill=g)
    return im.resize((n, n), Image.LANCZOS)
out = sys.argv[1]
icon(192).save(f'{out}/icon-192.png')
icon(512, 0.04).save(f'{out}/icon-512.png')
icon(180).save(f'{out}/apple-touch-icon.png')
