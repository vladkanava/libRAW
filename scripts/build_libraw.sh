#!/usr/bin/env bash
# Збірка LibRaw 0.21.4 у WebAssembly без потоків (не потребує COOP/COEP): public/libraw/libraw.{js,wasm}.
# Потрібен emcc (apt install emscripten). LibRaw: LGPL-2.1 або CDDL-1.0 (див. public/libraw/LICENSE.md).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC=${1:?шлях до розпакованого LibRaw-0.21.4}
OUT="$ROOT/public/libraw"; mkdir -p "$OUT"
OBJ=$(mktemp -d)
FLAGS="-O3 -DLIBRAW_NOTHREADS -DLIBRAW_OWN_SWAB -DNO_JASPER -DNO_LCMS -sDISABLE_EXCEPTION_CATCHING=0 -I$SRC -w"
for f in $(find "$SRC/src" -name '*.cpp' ! -name '*_ph.cpp'); do
  o="$OBJ/$(echo "${f#$SRC/src/}" | tr / _).o"
  em++ $FLAGS -c "$f" -o "$o" &
  while [ "$(jobs -r | wc -l)" -ge 8 ]; do sleep 0.2; done
done
wait
em++ $FLAGS "$ROOT/wasm/libraw_wrap.cpp" "$OBJ"/*.o -o "$OUT/libraw.js" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=2147483648 -sINITIAL_MEMORY=67108864 \
  -sEXPORTED_FUNCTIONS='["_lr_open","_lr_process","_lr_close","_lr_width","_lr_height","_lr_colors","_lr_bits","_lr_data","_lr_info","_lr_strerror","_malloc","_free"]' \
  -sEXPORTED_RUNTIME_METHODS='["UTF8ToString"]'
rm -rf "$OBJ"
ls -la "$OUT"
