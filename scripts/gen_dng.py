"""Власний синтетичний DNG (CC0): мозаїка Байєра RGGB 16 біт, без стиснення.
Сцена в лінійному sRGB: сіра шкала, кольорові плашки, градієнт. Сенсор має «власні» коефіцієнти каналів,
AsShotNeutral їх компенсує — так перевіряється баланс білого камери й матриця кольору."""
import struct, sys
import numpy as np
W, H = 600, 400
y, x = np.mgrid[0:H, 0:W].astype(np.float64)
img = np.zeros((H, W, 3))
img[:] = (0.18 * (x / W) ** 2.2)[..., None] * 0 + 0.18  # тло: середньо-сірий
# сіра шкала зверху
for i in range(6):
    img[20:120, 20 + i * 95:105 + i * 95] = [0.03, 0.06, 0.12, 0.25, 0.5, 0.9][i]
# кольорові плашки
cols = [(0.6, 0.05, 0.04), (0.05, 0.45, 0.06), (0.04, 0.08, 0.6), (0.55, 0.3, 0.2), (0.6, 0.55, 0.05), (0.05, 0.4, 0.5)]
for i, c in enumerate(cols):
    img[160:260, 20 + i * 95:105 + i * 95] = c
# горизонтальний градієнт унизу
img[300:380, 20:580] = (np.linspace(0, 1, 560) ** 2)[None, :, None]
gain = np.array([0.55, 1.0, 0.72])  # чутливість сенсора R, G, B
cam = img * gain
black, white = 256, 16383
mos = np.zeros((H, W))
mos[0::2, 0::2] = cam[0::2, 0::2, 0]
mos[0::2, 1::2] = cam[0::2, 1::2, 1]
mos[1::2, 0::2] = cam[1::2, 0::2, 1]
mos[1::2, 1::2] = cam[1::2, 1::2, 2]
raw = np.clip(black + mos * (white - black), 0, 65535).astype('>u2')

# XYZ(D65) → лінійний sRGB; камера = diag(gain) · це
M = np.array([[3.2404542, -1.5371385, -0.4985314], [-0.9692660, 1.8760108, 0.0415560], [0.0556434, -0.2040259, 1.0572252]])
CM = np.diag(gain) @ M
entries = []
def add(tag, typ, vals):
    entries.append((tag, typ, vals))
SHORT, LONG, RATIONAL, SRATIONAL, BYTE, ASCII = 3, 4, 5, 10, 1, 2
data = raw.tobytes()
add(254, LONG, [0]); add(256, LONG, [W]); add(257, LONG, [H]); add(258, SHORT, [16]); add(259, SHORT, [1]); add(262, SHORT, [32803])
add(271, ASCII, b'Proyavka\0'); add(272, ASCII, b'Synthetic DNG\0'); add(273, LONG, [0]); add(274, SHORT, [1]); add(277, SHORT, [1]); add(278, LONG, [H]); add(279, LONG, [len(data)]); add(284, SHORT, [1])
add(33421, SHORT, [2, 2]); add(33422, BYTE, [0, 1, 1, 2])
add(50706, BYTE, [1, 4, 0, 0]); add(50707, BYTE, [1, 1, 0, 0]); add(50708, ASCII, b'Proyavka Synthetic\0')
add(50714, LONG, [black]); add(50717, LONG, [white])
add(50721, SRATIONAL, [v for c in CM.flatten() for v in (int(round(c * 10000)), 10000)])
add(50728, RATIONAL, [v for g in gain for v in (int(round(g * 10000)), 10000)])
add(50778, SHORT, [21])
entries.sort()
size = {SHORT: 2, LONG: 4, RATIONAL: 8, SRATIONAL: 8, BYTE: 1, ASCII: 1}
ifd_off = 8; n = len(entries); extra = ifd_off + 2 + n * 12 + 4
blobs = []; ifd = struct.pack('>H', n)
for tag, typ, vals in entries:
    if typ == ASCII: raw_b = vals; cnt = len(vals)
    elif typ in (RATIONAL, SRATIONAL): cnt = len(vals) // 2; raw_b = struct.pack('>' + ('I' if typ == RATIONAL else 'i') * len(vals), *vals)
    else: cnt = len(vals); raw_b = struct.pack('>' + {SHORT: 'H', LONG: 'I', BYTE: 'B'}[typ] * cnt, *vals)
    if tag == 273: strip_entry = len(blobs)
    if len(raw_b) <= 4:
        ifd += struct.pack('>HHI', tag, typ, cnt) + raw_b.ljust(4, b'\0'); blobs.append(None)
    else:
        ifd += struct.pack('>HHII', tag, typ, cnt, extra); blobs.append(raw_b); extra += len(raw_b) + (len(raw_b) & 1)
ifd += struct.pack('>I', 0)
data_off = extra
# підставити StripOffsets
out = bytearray(b'MM\0*' + struct.pack('>I', ifd_off) + ifd)
for b in blobs:
    if b: out += b + (b'\0' if len(b) & 1 else b'')
assert len(out) == data_off
idx = [e[0] for e in entries].index(273)
struct.pack_into('>I', out, ifd_off + 2 + idx * 12 + 8, data_off)
out += data
open(sys.argv[1] if len(sys.argv) > 1 else 'tests/fixtures/synthetic.dng', 'wb').write(out)
print('ok', len(out))
