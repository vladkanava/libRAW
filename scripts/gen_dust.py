"""Тестове фото для відновлення (CC0): градієнтне «небо» з шумом, смугаста текстура внизу, темні «пилинки»."""
import numpy as np
from PIL import Image
W, H = 1200, 800
rng = np.random.default_rng(7)
y, x = np.mgrid[0:H, 0:W].astype(np.float32)
sky = np.stack([90 + 80 * y / H + 30 * x / W, 140 + 60 * y / H + 20 * x / W, 220 - 10 * y / H + 10 * x / W], -1)
img = sky + rng.normal(0, 3, (H, W, 1))
ground = (y > H * 0.7)
stripes = 110 + 40 * np.sin(x / 9.0) + 10 * np.sin(y / 5.0)
for c, k in enumerate([1.0, 0.85, 0.6]):
    img[..., c] = np.where(ground, stripes * k + rng.normal(0, 3, (H, W)), img[..., c])
for cx, cy, r in [(0.3, 0.3, 12), (0.6, 0.45, 16), (0.8, 0.2, 10), (0.5, 0.85, 12)]:
    d = np.hypot(x - cx * W, y - cy * H)
    a = np.clip((r - d) / 3 + 0.5, 0, 1)[..., None]
    img = img * (1 - a) + np.array([30, 25, 20]) * a
Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save('tests/fixtures/dust.jpg', quality=95)
