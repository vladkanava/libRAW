# Різкий перехід темне/світле для перевірки ореолів тонових інструментів (CC0).
import numpy as np
from PIL import Image
w, h = 1200, 800
lin = np.full((h, w), 0.03, np.float32)
lin[:, w // 2:] = 0.7
lin[300:500, 800:950] = 0.03  # темний предмет на світлому тлі
g = np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)
rng = np.random.default_rng(1)
g = np.clip(g + rng.normal(0, 0.004, g.shape), 0, 1)
Image.fromarray((np.stack([g] * 3, -1) * 255 + 0.5).astype(np.uint8)).save('tests/fixtures/step.png')
