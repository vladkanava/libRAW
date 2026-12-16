# LibRaw (WebAssembly-збірка)

`libraw.js` і `libraw.wasm` — LibRaw 0.21.4 (https://www.libraw.org), скомпільований Emscripten без змін у коді бібліотеки.

- Ліцензія LibRaw: на вибір **LGPL-2.1** (`LICENSE.LGPL.txt`) або **CDDL-1.0** (`LICENSE.CDDL.txt`); авторські права — `COPYRIGHT.txt`.
- Тут використано умови LGPL-2.1. Повторити збірку (або замінити бібліотеку власною зміненою версією) можна з вихідного коду LibRaw 0.21.4:
  `scripts/build_libraw.sh <тека з LibRaw-0.21.4>` (обгортка — `wasm/libraw_wrap.cpp`).
- Параметри збірки: однопотокова (`LIBRAW_NOTHREADS`), без SharedArrayBuffer, `LIBRAW_OWN_SWAB` (вбудований у musl `swab` не працює на місці), без zlib/libjpeg/LCMS/JasPer.
