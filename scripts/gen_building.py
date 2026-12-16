"""Тестове фото (CC0): фасад із вікнами, знятий знизу — вертикалі сходяться догори."""
import numpy as np
from PIL import Image, ImageDraw
W, H = 1200, 900
fw, fh = 700, 820
fac = Image.new('RGB', (fw, fh), (120, 112, 100))
d = ImageDraw.Draw(fac)
for r in range(9):
    for c in range(6):
        x0, y0 = 40 + c * 110, 40 + r * 88
        d.rectangle([x0, y0, x0 + 60, y0 + 52], fill=(45, 55, 70))
quad = [(350, 80), (850, 80), (950, 880), (250, 880)]  # ліво-верх, право-верх, право-низ, ліво-низ
def coeffs(src, dst):
    A = []; B = []
    for (x, y), (u, v) in zip(dst, src):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); B += [u, v]
    return np.linalg.solve(np.array(A, float), np.array(B, float)).tolist()
c = coeffs([(0, 0), (fw, 0), (fw, fh), (0, fh)], quad)
warped = fac.transform((W, H), Image.PERSPECTIVE, c, Image.BICUBIC)
mask = Image.new('L', (fw, fh), 255).transform((W, H), Image.PERSPECTIVE, c, Image.BICUBIC)
y = np.linspace(0, 1, H)[:, None, None]
sky = np.broadcast_to(np.array([150, 185, 230]) * (1 - 0.25 * y) + np.array([60, 50, 20]) * y, (H, W, 3))
img = Image.fromarray(sky.astype(np.uint8))
img.paste(warped, (0, 0), mask)
ImageDraw.Draw(img).rectangle([0, 880, W, H], fill=(70, 70, 66))
img.save('tests/fixtures/building.jpg', quality=92)
