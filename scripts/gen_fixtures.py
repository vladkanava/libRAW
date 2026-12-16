# Генерує тестові зображення (власні, без ліцензійних обмежень).
import numpy as np, sys
from PIL import Image, ImageDraw, ImageFilter
out = sys.argv[1]
rng = np.random.default_rng(1)
def save(a, name, **kw):
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(f'{out}/{name}', **kw)
W, H = 1600, 1067
y, x = np.mgrid[0:H, 0:W] / np.array([H, W])[:, None, None]
# пейзаж: небо-градієнт, сонце, пагорби, дерева
sky = np.stack([90 + 120 * y, 150 + 80 * y, 235 - 40 * y], -1)
img = sky.copy()
hill = 0.62 + 0.06 * np.sin(x * 9) + 0.03 * np.sin(x * 23)
mask = y > hill
ground = np.stack([60 + 40 * (1 - y), 110 + 30 * np.sin(x * 40) * 0.2 + 30 * (1 - y), 40 + 0 * y], -1)
img[mask] = ground[mask]
sun = ((x - 0.75) ** 2 * (W / H) ** 2 + (y - 0.25) ** 2) < 0.004
img[sun] = [255, 250, 230]
img += rng.normal(0, 3, img.shape)
save(img, 'landscape.jpg', quality=92)
# градієнти для перевірки смуг
g = np.stack([x * 255, x * 255, x * 255], -1)[:256]
g2 = np.stack([x * 255, (1 - x) * 255, 128 + 0 * x], -1)[:256]
save(np.concatenate([g, g2], 0), 'gradients.png')
# портрет (вертикальний): обличчя-еліпс тону шкіри, волосся, одяг
Wp, Hp = 900, 1200
img = np.full((Hp, Wp, 3), [70, 80, 95], float)
im = Image.fromarray(img.astype(np.uint8)); d = ImageDraw.Draw(im)
d.ellipse([280, 300, 620, 780], fill=(224, 172, 140))
d.ellipse([260, 220, 640, 520], fill=(60, 40, 30))
d.ellipse([300, 360, 600, 760], fill=(226, 175, 142))
d.rectangle([180, 820, 720, 1200], fill=(40, 70, 140))
d.ellipse([370, 500, 410, 530], fill=(40, 30, 30)); d.ellipse([490, 500, 530, 530], fill=(40, 30, 30))
d.arc([400, 600, 500, 680], 20, 160, fill=(150, 60, 60), width=6)
im = im.filter(ImageFilter.GaussianBlur(1.5))
a = np.asarray(im).astype(float) + rng.normal(0, 4, (Hp, Wp, 3))
save(a, 'portrait.jpg', quality=90)
# нічний кадр: темний, шум, ліхтарі
Wn, Hn = 1200, 800
a = np.full((Hn, Wn, 3), 8.0) + rng.normal(0, 6, (Hn, Wn, 3))
im = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)); d = ImageDraw.Draw(im)
for cx in range(100, 1200, 250): d.ellipse([cx - 12, 300 - 12, cx + 12, 300 + 12], fill=(255, 210, 120))
d.rectangle([0, 560, 1200, 800], fill=(25, 22, 30))
im = im.filter(ImageFilter.GaussianBlur(0.8))
save(np.asarray(im).astype(float) + rng.normal(0, 5, (Hn, Wn, 3)), 'night.jpg', quality=90)
# контрове світло: яскравий фон, темний силует
a = np.full((Hn, Wn, 3), [250, 240, 220], float)
im = Image.fromarray(a.astype(np.uint8)); d = ImageDraw.Draw(im)
d.ellipse([500, 200, 700, 400], fill=(35, 30, 28)); d.rectangle([450, 380, 750, 800], fill=(30, 28, 26))
save(np.asarray(im).astype(float) + rng.normal(0, 3, (Hn, Wn, 3)), 'backlit.jpg', quality=90)

# ramp.png: сірий клин 0…255 (1024×256) для перевірки кривих повзунків
_r = np.tile(np.linspace(0, 255, 1024).round().astype(np.uint8), (256, 1))
save(np.stack([_r] * 3, -1).astype(float), 'ramp.png')
