# Генерує тестове фото 48 Мп (8000×6000) — власний синтетичний вміст (CC0).
import sys
import numpy as np
from PIL import Image
W, H = 8000, 6000
y, x = np.mgrid[0:H, 0:W].astype(np.float32)
sky = np.stack([90 + 60 * y / H, 140 + 60 * y / H, 230 - 30 * y / H], -1)
hill = (H * 0.55 + 400 * np.sin(x / 700) + 150 * np.sin(x / 190 + 1)) < y
ground = np.stack([60 + 20 * np.sin(x / 40), 120 + 25 * np.sin(x / 55), 50 + 0 * x], -1)
img = np.where(hill[..., None], ground, sky)
rng = np.random.default_rng(1)
img += rng.normal(0, 4, img.shape).astype(np.float32)
Image.fromarray(np.clip(img, 0, 255).astype(np.uint8)).save(sys.argv[1] if len(sys.argv) > 1 else 'big48.jpg', quality=88)
