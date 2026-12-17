# Іконка й заставка «Проявки»: скляна лінза на графітовому тлі, кольоровий перехід від теплого до холодного
# (як проявлення знімка). Власний малюнок, CC0. Запуск: python3 scripts/gen_icons.py
import numpy as np
from PIL import Image
out = 'public/icons'

def lens(S, bg=True, corner=True):
    y, x = (np.mgrid[0:S, 0:S] + 0.5) / S
    img = np.zeros((S, S, 4))
    if bg:
        g = 0.13 + 0.06 * (1 - y)                       # графіт із легким світлом згори
        img[..., 0] = g; img[..., 1] = g; img[..., 2] = g * 1.06; img[..., 3] = 1
        # м'яка пляма світла за лінзою
        d = np.hypot(x - 0.5, y - 0.56)
        glow = np.exp(-(d / 0.36) ** 2) * 0.10
        img[..., 0] += glow * 1.0; img[..., 1] += glow * 0.8; img[..., 2] += glow * 0.9
    cx, cy, R = 0.5, 0.5, 0.31
    d = np.hypot(x - cx, y - cy)
    a = np.clip((R - d) * S / 1.2, 0, 1)                  # згладжений край кола
    t = np.clip((x - cx + y - cy) / (2 * R) + 0.5, 0, 1)  # діагональний перехід
    warm = np.array([1.0, 0.62, 0.30]); mid = np.array([0.93, 0.36, 0.52]); cool = np.array([0.26, 0.52, 1.0])
    col = np.where(t[..., None] < 0.5, warm + (mid - warm) * (t[..., None] * 2), mid + (cool - mid) * ((t[..., None] - 0.5) * 2))
    # скло: затемнення до краю, яскравий відблиск угорі, тонкий світлий край
    rr = d / R
    shade = 0.78 + 0.22 * np.cos(np.clip(rr, 0, 1) * np.pi / 2)
    col = col * shade[..., None]
    hl = np.exp(-(((x - cx) / (R * 0.62)) ** 2 + ((y - (cy - R * 0.52)) / (R * 0.26)) ** 2)) * 0.55
    col = col + hl[..., None] * (1 - col) 
    rim = np.exp(-(((d - R * 0.965) * S) / (S * 0.008)) ** 2) * (0.35 + 0.45 * (1 - y))
    col = col + rim[..., None] * (1 - col)
    # внутрішнє кільце-діафрагма
    ring = np.exp(-(((d - R * 0.56) * S) / (S * 0.006)) ** 2) * 0.22
    col = col + ring[..., None] * (1 - col)
    img[..., :3] = img[..., :3] * (1 - a[..., None]) + col * a[..., None]
    img[..., 3] = np.maximum(img[..., 3], a)
    return np.clip(img, 0, 1)

def save(arr, path, size):
    im = Image.fromarray((arr * 255 + 0.5).astype(np.uint8), 'RGBA').resize((size, size), Image.LANCZOS)
    im.convert('RGB').save(path)

big = lens(2048)
save(big, f'{out}/icon-512.png', 512)
save(big, f'{out}/icon-192.png', 192)
save(big, f'{out}/apple-touch-icon.png', 180)
# заставка iPhone 6.9″ (440×956 pt, 3×): лінза по центру й назва
W, H = 1320, 2868
bgc = np.zeros((H, W, 3)); yy = np.linspace(0, 1, H)[:, None]
bgc[...] = (0.11 + 0.03 * (1 - yy))[..., None] * np.array([1, 1, 1.06])
splash = Image.fromarray((bgc * 255).astype(np.uint8))
l = Image.fromarray((lens(1200, bg=False) * 255 + 0.5).astype(np.uint8), 'RGBA').resize((600, 600), Image.LANCZOS)
splash.paste(l, ((W - 600) // 2, (H - 600) // 2 - 120), l)
splash.save(f'{out}/splash-1320x2868.png')
