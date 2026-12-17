# Тестові «вади» поверх фото суспільного надбання (NASA): родимки, прищики, пляма на шкірі; пилинки й дріт на небі.
# Чисті оригінали — tests/fixtures/pd-portrait.jpg і pd-aircraft-sky.jpg; координати вад — у tests/e2e/heal.spec.ts.
import numpy as np, sys
from PIL import Image
fx = sys.argv[1] if len(sys.argv) > 1 else 'tests/fixtures'
rng = np.random.default_rng(7)

def blend(a, cx, cy, rx, ry, color, strength, soft=0.45, rough=0.0):
    H, W, _ = a.shape
    y, x = np.mgrid[0:H, 0:W].astype(float)
    d = np.sqrt(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2)
    if rough: d = d * (1 + rough * np.sin(np.arctan2(y - cy, x - cx) * 3 + 1.3))
    al = strength * np.clip((1 - d) / soft, 0, 1) ** 1.2
    a[:] = a * (1 - al[..., None]) + np.array(color, float) * al[..., None]

# портрет
a = np.asarray(Image.open(f'{fx}/pd-portrait.jpg').convert('RGB')).astype(float)
blend(a, 440, 445, 6, 6, (70, 42, 30), 0.92)        # родимка на щоці
blend(a, 588, 300, 5, 5, (80, 50, 36), 0.9)         # родимка на лобі
blend(a, 470, 565, 5, 5.5, (75, 45, 34), 0.9)       # родимка на підборідді
blend(a, 562, 452, 8, 8, (205, 80, 70), 0.75, 0.8)  # прищик (червонуватий)
blend(a, 559, 449, 2.5, 2.5, (255, 235, 220), 0.5, 0.9)
blend(a, 430, 290, 15, 9, (150, 95, 65), 0.55, 0.7, rough=0.15)  # пляма на шкірі
Image.fromarray(np.clip(a + rng.normal(0, 0.5, a.shape), 0, 255).astype(np.uint8)).save(f'{fx}/blemish-portrait.jpg', quality=93)

# небо
a = np.asarray(Image.open(f'{fx}/pd-aircraft-sky.jpg').convert('RGB')).astype(float)
blend(a, 300, 150, 9, 9, (40, 50, 70), 0.45, 0.9)    # пилинка (розмита)
blend(a, 900, 100, 7, 7, (30, 40, 60), 0.55, 0.8)
blend(a, 1100, 250, 12, 12, (50, 60, 80), 0.3, 1.0)
H, W, _ = a.shape
y, x = np.mgrid[0:H, 0:W].astype(float)
wy = 330 - 50 * (x / W) + 40 * np.sin(np.pi * x / W)  # дріт із провисанням
al = np.clip(1.8 - np.abs(y - wy), 0, 1) * 0.8
a[:] = a * (1 - al[..., None]) + np.array([25, 28, 35], float) * al[..., None]
Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(f'{fx}/blemish-sky.jpg', quality=93)
