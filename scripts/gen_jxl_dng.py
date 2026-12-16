# DNG, сирі дані якого стиснені методом, що LibRaw не підтримує (52546 = JPEG XL),
# з вбудованим JPEG-переглядом 320x200 (ліва половина червона, права синя) і Orientation=6 в IFD0.
import io, struct
from PIL import Image

im = Image.new('RGB', (320, 200), (200, 30, 30))
im.paste((30, 30, 200), (160, 0, 320, 200))
b = io.BytesIO(); im.save(b, 'JPEG', quality=95); jpg = b.getvalue()
raw = bytes(64 * 64 * 2)  # «стиснені» сирі дані — нечитабельні

def ifd(entries, data_off):
    # entries: (tag, type, count, value(int) or bytes)
    out = struct.pack('<H', len(entries)); extra = b''
    for tag, typ, cnt, val in sorted(entries, key=lambda e: e[0]):
        if isinstance(val, bytes):
            if len(val) <= 4: out += struct.pack('<HHI', tag, typ, cnt) + val.ljust(4, b'\0')
            else: out += struct.pack('<HHII', tag, typ, cnt, data_off + len(extra)); extra += val + (b'\0' if len(val) % 2 else b'')
        elif typ == 3: out += struct.pack('<HHIHH', tag, typ, cnt, val, 0)
        else: out += struct.pack('<HHII', tag, typ, cnt, val)
    return out + struct.pack('<I', 0), extra

def sz(n): return 2 + 12 * n + 4
# розкладка: заголовок 8 | IFD0 | дані IFD0 | SubIFD | дані SubIFD | jpeg | raw
n0, n1 = 13, 12
ifd0_off = 8
def build():
    # два проходи: спершу дізнатися довжини extra
    jpg_off = raw_off = sub_off = 0
    for _ in range(3):
        e0 = [(254, 4, 1, 1), (256, 4, 1, 320), (257, 4, 1, 200), (258, 3, 3, struct.pack('<HHH', 8, 8, 8)),
              (259, 3, 1, 7), (262, 3, 1, 6), (271, 2, 6, b'Test\0\0'), (272, 2, 8, b'JXL-DNG\0'), (273, 4, 1, jpg_off),
              (274, 3, 1, 6), (277, 3, 1, 3), (279, 4, 1, len(jpg)), (330, 4, 1, sub_off), (50706, 1, 4, bytes([1, 7, 0, 0]))]
        d0_off = ifd0_off + sz(len(e0))
        t0, x0 = ifd(e0, d0_off)
        sub_off = d0_off + len(x0)
        e1 = [(254, 4, 1, 0), (256, 4, 1, 64), (257, 4, 1, 64), (258, 3, 1, 16), (259, 3, 1, 52546), (262, 3, 1, 32803),
              (273, 4, 1, raw_off), (277, 3, 1, 1), (279, 4, 1, len(raw)), (33421, 3, 2, struct.pack('<HH', 2, 2)),
              (33422, 1, 4, bytes([0, 1, 1, 2])), (50717, 4, 1, 4095)]
        d1_off = sub_off + sz(len(e1))
        t1, x1 = ifd(e1, d1_off)
        jpg_off = d1_off + len(x1)
        raw_off = jpg_off + len(jpg)
    return b'II*\0' + struct.pack('<I', ifd0_off) + t0 + x0 + t1 + x1 + jpg + raw

open('tests/fixtures/jxl-preview.dng', 'wb').write(build())
